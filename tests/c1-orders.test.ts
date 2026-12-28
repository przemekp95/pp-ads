import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { companyFixture } from "../apps/api/c1/company.js";
import { Quotes } from "../apps/api/c1/quotes.js";
import { OrderStore } from "../apps/api/c1/order-store.js";

const scope = {
  placement: "pre-roll",
  period: "day",
  format: "video",
  targeting: "all",
} as const;
function setup(t: TestContext) {
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const dir = mkdtempSync(join(tmpdir(), "c1-orders-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = Date.UTC(2026, 0);
  function open() {
    const store = new OrderStore(a.directory, dir);
    t.after(() => store.close());
    const quotes = new Quotes(a.directory, () => now, 2300, undefined, store);
    return { store, quotes };
  }
  const { store, quotes } = open();
  quotes.reprice(a.operator, scope, 2700);
  const offer = quotes.quote(a.campaign, { ...scope, net: 10000 });
  const request = { quoteId: offer.id, version: offer.version, key: "once" };
  return {
    a,
    b,
    dir,
    open,
    store,
    quotes,
    offer,
    request,
    expire: () => (now = offer.expiresAt),
  };
}
test("lost response survives restart, expiry and repricing without a fresh credit", (t) => {
  const { a, open, store, quotes, offer, request, expire } = setup(t);
  let id = "";
  assert.throws(() => {
    const accepted = quotes.accept(a.finance, request);
    id = accepted.id;
    quotes.cover(a.operator, id, offer.gross);
    assert.ok(quotes.consume(a.tenant, id, scope, "one"));
    throw Error("timeout after commit");
  }, /timeout after commit/);
  store.close();
  expire();
  const q = open().quotes;
  const paid = q.accept(a.finance, request);
  assert.equal(paid.id, id);
  assert.deepEqual(paid.quote, offer);
  assert.ok(Object.isFrozen(paid) && Object.isFrozen(paid.quote));
  assert.deepEqual(q.order(a.finance, id), paid);
  assert.throws(() => q.cover(a.operator, id, offer.gross));
  assert.equal(q.consume(a.tenant, id, scope, "one"), false);
  assert.equal(q.quote(a.campaign, { ...scope, net: 10000 }).cpm, 2700);
  q.reprice(a.operator, scope, 2900);
  assert.deepEqual(q.accept(a.finance, request), paid);
  assert.throws(() => q.accept(a.finance, { ...request, key: "other" }));
  assert.throws(() =>
    q.accept(a.finance, { ...request, version: request.version + 1 }),
  );
});
test("persistent replay is bound to the tenant and original finance membership", (t) => {
  const { a, b, quotes, request, open } = setup(t);
  const accepted = quotes.accept(a.finance, request);
  const peer = open().quotes;
  for (const session of [a.campaign, a.reader, b.finance]) {
    assert.throws(() => peer.accept(session, request));
    assert.throws(() => peer.order(session, accepted.id));
  }
  assert.throws(() => peer.accept(a.owner, request));
  const other = peer.quote(b.campaign, { ...scope, net: 10000 });
  assert.notEqual(
    peer.accept(b.finance, {
      ...request,
      quoteId: other.id,
      version: other.version,
    }).id,
    accepted.id,
  );
  a.directory.remove(a.owner, "finance");
  const fresh = a.directory.accept(
    a.directory.invite(a.owner, "finance", "finance"),
    "finance",
  );
  for (const s of [a.finance, fresh])
    assert.throws(() => peer.accept(s, request));
});
test("failed persistence leaves no volatile order, another writer invalidates old rates", (t) => {
  const { a, dir, quotes, request, open } = setup(t);
  const db = new DatabaseSync(join(dir, "orders.sqlite"));
  t.after(() => db.close());
  db.exec(
    "CREATE TRIGGER stop_accept BEFORE INSERT ON accepted_orders BEGIN SELECT RAISE(ABORT,'offline'); END",
  );
  assert.throws(() => quotes.accept(a.finance, request), /offline/);
  db.exec("DROP TRIGGER stop_accept");
  const peer = open().quotes;
  peer.reprice(a.operator, scope, 2800);
  assert.throws(() => quotes.accept(a.finance, request));
  const next = quotes.quote(a.campaign, { ...scope, net: 10000 });
  const accepted = quotes.accept(a.finance, {
    ...request,
    quoteId: next.id,
    version: next.version,
  });
  assert.equal(accepted.quote.cpm, 2800);
  assert.throws(() => db.exec("DELETE FROM accepted_orders"), /immutable/);
  assert.throws(
    () => db.exec("UPDATE accepted_orders SET payload='{}'"),
    /immutable/,
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM accepted_orders").get()?.n,
    1,
  );
});

test("a fresh process reads only committed order terms after connection close", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { a, dir, store, quotes, request } = setup(t);
  const accepted = quotes.accept(a.finance, request);
  store.close();
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {DatabaseSync} from "node:sqlite";
 const db=new DatabaseSync(process.argv[1],{readOnly:true});
 const rows=db.prepare("SELECT payload FROM accepted_orders").all();
 db.close();
 process.stdout.write(JSON.stringify(rows.map(r=>JSON.parse(r.payload))));
 `,
      join(dir, "orders.sqlite"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), [accepted]);
});
test("durable store cannot serve a session from a different directory or let finance change prices", (t) => {
  const { a, store, quotes, request } = setup(t);
  const order = quotes.accept(a.finance, request);
  const other = companyFixture();
  const invalid = () =>
    new Quotes(other.directory, Date.now, 2300, undefined, store).order(
      a.finance,
      order.id,
    );
  assert.throws(invalid);
  assert.throws(() => store.reprice(a.finance, scope, 100));
});
test("a finance session alone cannot store an invented acceptance", (t) => {
  const { a, store, quotes, request } = setup(t);
  const accepted = quotes.accept(a.finance, request);
  const fake = {
    ...accepted,
    id: "invented",
    quote: { ...accepted.quote, id: "other", gross: 1 },
  };
  assert.throws(() => store.append(a.finance, "invented", fake));
  assert.throws(() => quotes.order(a.owner, "invented"));
});
test("an identically named replacement directory cannot adopt the prior catalog's file", (t) => {
  const { a, store, dir, quotes, request } = setup(t);
  const accepted = quotes.accept(a.finance, request);
  store.close();
  const copy = companyFixture();
  assert.equal(
    copy.directory.authorize(copy.finance, "finance").epoch,
    accepted.acceptedEpoch,
  );
  assert.throws(() => new OrderStore(copy.directory, dir), /Quote refused/);
});
