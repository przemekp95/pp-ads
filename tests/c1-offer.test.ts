import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companyFixture } from "../apps/api/c1/company.js";
import { OrderStore } from "../apps/api/c1/order-store.js";
import { Quotes, type Scope } from "../apps/api/c1/quotes.js";

const scope: Scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
};

test("#49 finance sees exact terms before acceptance, and the same frozen terms after repricing", (t) => {
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const dir = mkdtempSync(join(tmpdir(), "offer-"));
  const store = new OrderStore(a.directory, dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let now = Date.UTC(2026, 0, 1);
  const q = new Quotes(a.directory, () => now, 2300, undefined, store);
  const issue = () => q.quote(a.campaign, { ...scope, net: 10000 });
  const first = issue();
  const expired = issue();
  const terms = q.present(a.finance, first.id);
  assert.throws(() => q.present(b.finance, first.id));
  assert.throws(() => q.present(a.reader, first.id));
  assert.ok(terms.includes(first.id));
  assert.ok(terms.includes(first.terms));
  assert.match(terms, /4000 emisji/);
  for (const field of [
    "25,00 PLN",
    "100,00 PLN",
    "23,00 PLN",
    "123,00 PLN",
    "2026-01-01T00:15:00.000Z",
  ])
    assert.ok(terms.includes(field));
  t.diagnostic(terms);
  now = first.expiresAt - 1;
  const order = q.accept(a.finance, {
    quoteId: first.id,
    key: "last",
    version: 1,
  });
  now++;
  assert.throws(() => q.present(a.finance, expired.id));
  assert.throws(() =>
    q.accept(a.finance, { quoteId: expired.id, key: "late", version: 1 }),
  );
  const prior = issue();
  const version = q.reprice(a.operator, scope, 2600);
  assert.throws(() => q.present(a.finance, prior.id));
  assert.throws(() =>
    q.accept(a.finance, { quoteId: prior.id, key: "new", version: 1 }),
  );
  const next = issue();
  assert.equal(next.version, version);
  const changed = q.present(a.finance, next.id);
  assert.match(changed, /26,00 PLN/);
  assert.match(changed, /3846 emisji/);
  t.diagnostic(changed);
  const accepted = q.accept(a.finance, {
    quoteId: next.id,
    version,
    key: "new",
  });
  assert.notEqual(accepted.id, order.id);
  const peer = new OrderStore(a.directory, dir);
  try {
    const restored = new Quotes(a.directory, () => now, 2300, undefined, peer);
    for (const result of [order, accepted]) {
      const saved = restored.order(a.finance, result.id);
      assert.deepEqual(saved, result);
      assert.throws(() => restored.order(b.finance, result.id));
      t.diagnostic(
        JSON.stringify({
          order: saved.id,
          quote: saved.quote.id,
          version: saved.quote.version,
          acceptedBy: saved.acceptedBy,
          at: new Date(saved.acceptedAt).toISOString(),
        }),
      );
    }
  } finally {
    peer.close();
  }
});
test("#49 changing one rate affects exactly one placement, format, period, target and tenant", () => {
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const q = new Quotes(a.directory, Date.now, 2300);
  const variants: Scope[] = [
    scope,
    { ...scope, placement: "mid-roll" },
    { ...scope, format: "audio" },
    { ...scope, period: "week" },
    { ...scope, targeting: "context" },
  ];
  const prices = () =>
    [
      ...variants.map((s) => q.quote(a.campaign, { ...s, net: 10000 })),
      q.quote(b.campaign, { ...scope, net: 10000 }),
    ].map((v) => [v.version, v.cpm]);
  const before = prices();
  q.reprice(a.operator, scope, 2700);
  assert.deepEqual(prices(), [[2, 2700], ...before.slice(1)]);
});
