import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { CompanyResources } from "../apps/api/c1/resources.js";
import { CompanyDirectory, companyFixture } from "../apps/api/c1/company.js";

function fixture(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(tmpdir() + "/c1-");
  t.after(() => rmSync(dir, { recursive: true }));
  let now = 1000;
  const directory = new CompanyDirectory();
  const a = companyFixture("alpha", directory),
    b = companyFixture("bravo", directory);
  const store = new CompanyResources(directory, dir, () => now);
  return {
    directory,
    store,
    a,
    b,
    advance: () => {
      now += 60000;
    },
  };
}
test("C1 files, cold/hot cache, queue, scoped reports, CSV and links in both directions", (t) => {
  const { a, b, store, advance } = fixture(t);
  const payload = (x: typeof a) => (x === a ? "alpha" : "bravo-private");
  for (const x of [a, b]) {
    store.put(x.campaign, "same", Buffer.from(payload(x)));
    store.put(x.owner, x.tenant, Buffer.alloc(x === a ? 11 : 22));
    store.enqueue(x.campaign, "same");
    store.enqueue(x.campaign, x.tenant);
  }
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const token = store.grant(x.reader, "same");
    assert.equal(store.read(x.reader, "same").toString(), payload(x));
    store.read(x.reader, "same").fill(0);
    assert.equal(store.download(x.reader, token).toString(), payload(x));
    assert.throws(() => store.download(y.reader, token));
    assert.throws(() => store.download(x.owner, token));
    assert.throws(() => store.download(x.reader, token + "a"));
    assert.throws(() => store.grant(y.owner, x.tenant));
    assert.throws(() => store.read(y.reader, x.tenant));
    assert.throws(() => store.enqueue(y.campaign, x.tenant));
    assert.throws(() => store.consume(y.campaign, x.tenant));
    assert.throws(() => store.put(x.owner, "same", Buffer.from("replace")));
    assert.equal(store.consume(x.owner, "same").toString(), payload(x));
    assert.throws(() => store.consume(x.owner, "same"));
    assert.deepEqual(store.report(x.reader), [
      { id: "same", size: payload(x).length },
      { id: x.tenant, size: x === a ? 11 : 22 },
    ]);
    const csv = store.exportCsv(x.finance);
    assert.equal(
      csv,
      `id,bytes\r\nsame,${payload(x).length}\r\n${x.tenant},${x === a ? 11 : 22}\r\n`,
    );
    assert.equal(store.consume(x.owner, x.tenant).length, x === a ? 11 : 22);
    assert.throws(() => store.exportCsv(x.reader));
    assert.throws(() => store.put(x.reader, "new", Buffer.from("denied")));
    for (const id of [
      "../" + y.tenant,
      "a/b",
      "a%2fb",
      "a\0b",
      "=formula",
      "..",
      "",
      "a\nb",
    ]) {
      assert.throws(() => store.put(x.campaign, id, Buffer.from("invalid")));
      assert.throws(() => store.read(x.owner, id));
    }
    advance();
    assert.throws(() => store.download(x.reader, token));
  }
});
test("C1 removal invalidates cached reads, queued work, exports and grants even after rejoin", (t) => {
  const { a: first, b: second, directory, store } = fixture(t);
  for (const a of [first, second]) {
    const session = a.campaign;
    store.put(session, "object", Buffer.from("one"));
    store.enqueue(session, "object");
    store.put(a.owner, "unqueued", Buffer.from("two"));
    store.put(a.owner, "queued", Buffer.from("three"));
    store.enqueue(a.owner, "queued");
    const link = store.grant(session, "object");
    assert.equal(store.download(session, link).toString(), "one");
    const user = directory.authorize(session, "read").user;
    directory.remove(a.owner, user);
    for (const operation of [
      () => store.read(session, "object"),
      () => store.put(session, "new", Buffer.from("two")),
      () => store.consume(session, "queued"),
      () => store.enqueue(session, "unqueued"),
      () => store.report(session),
      () => store.grant(session, "object"),
      () => store.download(session, link),
      () => store.consume(a.owner, "object"),
    ])
      assert.throws(operation, /Access denied/);
    assert.equal(store.consume(a.owner, "queued").toString(), "three");
    store.enqueue(a.owner, "unqueued");
    assert.equal(store.consume(a.owner, "unqueued").toString(), "two");
    assert.throws(() => store.read(a.owner, "new"), /unavailable/);
    const again = directory.accept(
      directory.invite(a.owner, user, "campaign"),
      user,
    );
    assert.throws(() => store.download(again, link));
    assert.throws(() => store.download(session, link));
    assert.equal(store.read(again, "object").toString(), "one");
    assert.ok(store.exportCsv(a.finance));
    directory.remove(a.owner, directory.authorize(a.finance, "read").user);
    assert.throws(() => store.exportCsv(a.finance), /Access denied/);
  }
});

test("C1 SQL checks membership again before commit and before returning a pending read", async (t) => {
  const { OracleResources } =
    await import("../apps/api/c1/resources-oracle.js");
  const db = (await import("oracledb")).default;
  const { a, b, directory } = fixture(t);
  let commits = 0,
    rollbacks = 0;
  const users = [a, b];
  t.mock.method(db, "getConnection", async () => ({
    async execute() {
      const x = users.shift();
      assert.ok(x);
      directory.remove(x.owner, directory.authorize(x.campaign, "read").user);
      return { rows: [[123]] };
    },
    async commit() {
      commits++;
    },
    async rollback() {
      rollbacks++;
    },
    async close() {},
  }));
  const oracle = new OracleResources(directory);
  await assert.rejects(oracle.put(a.campaign, "same", 123));
  await assert.rejects(oracle.read(b.campaign, "same"));
  assert.equal(commits, 0);
  assert.equal(rollbacks, 2);
  assert.equal(users.length, 0);
});

test("C1 unavailable companies cannot use cached objects or issue exports and grants", (t) => {
  const { a, b, directory, store } = fixture(t);
  for (const x of [a, b]) {
    store.put(x.owner, "same", Buffer.from(x.tenant));
    const link = store.grant(x.reader, "same");
    store.download(x.reader, link);
    directory.approve(x.operator, "billing", false);
    assert.throws(() => store.download(x.reader, link));
    assert.throws(() => store.read(x.owner, "same"));
    assert.throws(() => store.grant(x.owner, "same"));
    assert.throws(() => store.report(x.owner));
    assert.throws(() => store.exportCsv(x.finance));
    assert.throws(() => store.enqueue(x.campaign, "same"));
  }
});

test("logout invalidates warm cache access, queue and session links even after a fresh login", (t) => {
  const { a, b, directory, store } = fixture(t);
  for (const x of [a, b]) {
    store.put(x.campaign, "same", Buffer.from(x.tenant));
    store.enqueue(x.campaign, "same");
  }
  const token = store.grant(a.campaign, "same");
  assert.equal(store.download(a.campaign, token).toString(), a.tenant);
  directory.logout(a.campaign);
  const active = a.signIn("campaign");
  for (const op of [
    () => store.report(a.campaign),
    () => store.read(a.campaign, "same"),
    () => store.put(a.campaign, "new", Buffer.from("x")),
    () => store.download(a.campaign, token),
    () => store.download(active, token),
    () => store.download(b.campaign, token),
    () => store.consume(a.owner, "same"),
  ])
    assert.throws(op);
  assert.equal(store.consume(b.owner, "same").toString(), b.tenant);
  assert.equal(store.read(active, "same").toString(), a.tenant);
});
