import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkout, SimProvider } from "../apps/api/c1/checkout.js";
import { companyFixture } from "../apps/api/c1/company.js";
import { OrderStore } from "../apps/api/c1/order-store.js";
import { Quotes } from "../apps/api/c1/quotes.js";

const scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
} as const;
test("provider timeout survives reopening both stores and prices with fresh payment verification", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-recovery-"));
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  let now = Date.now();
  let credit = 0;
  const gate = {
    canCharge: () => true,
    summary: async () => ({ credit }),
  };
  const open = () => {
    const store = new OrderStore(a.directory, dir);
    const provider = new SimProvider(dir, () => now);
    const quotes = new Quotes(a.directory, () => now, 2300, gate, store);
    const checkout = new Checkout(quotes, provider, gate, async (order) => {
      assert.equal(order.amount, 12300);
    });
    return {
      provider,
      quotes,
      checkout,
      close() {
        provider.close();
        store.close();
      },
    };
  };
  let app = open();
  t.after(() => {
    app.close();
    rmSync(dir, { recursive: true });
  });
  const quote = app.quotes.quote(a.campaign, { ...scope, net: 10000 });
  const order = app.quotes.accept(a.finance, {
    quoteId: quote.id,
    version: quote.version,
    key: "order",
  });
  const input = { orderId: order.id, key: "pay" };
  app.provider.loseNextReply();
  await assert.rejects(app.checkout.start(a.finance, input), /timeout/i);
  const initial = app.provider.lookup(order.id);
  assert.ok(initial);
  app.close();
  now += 61000;
  app = open();
  app.quotes.reprice(a.operator, scope, 3500);
  await assert.rejects(app.checkout.start(b.finance, input));
  const retries = await Promise.all(
    [input, { ...input, key: "different" }].map((req) =>
      app.checkout.start(a.finance, req),
    ),
  );
  for (const retry of retries)
    assert.equal(retry.transactionId, initial.transactionId);
  assert.deepEqual(app.provider.all(), [initial]);
  assert.equal(app.quotes.consume(a.tenant, order.id, scope, "new"), false);
  assert.equal(await app.quotes.confirm(a.campaign, order.id), false);
  assert.equal(
    app.quotes.consume(a.tenant, order.id, scope, "before-payment"),
    false,
  );
  app.provider.settle(retries[0].transactionId, "paid");
  credit = 12300;
  await assert.rejects(app.quotes.confirm(b.campaign, order.id));
  await assert.rejects(app.quotes.confirm(a.finance, order.id));
  assert.equal(await app.quotes.confirm(a.campaign, order.id), true);
  assert.equal(
    app.quotes.consume(a.tenant, order.id, scope, "after-payment"),
    true,
  );
  assert.throws(() => app.quotes.payable(b.finance, order.id));
  now = order.endsAt;
  assert.throws(() => app.quotes.payable(a.finance, order.id));
  await assert.rejects(app.checkout.start(a.finance, input));
});

test("the full payment amount cannot replenish an exhausted order after reopening", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-consumed-"));
  const a = companyFixture();
  const gate = {
    canCharge: () => true,
    summary: async () => ({ credit: 12300 }),
  };
  const open = () => {
    const store = new OrderStore(a.directory, dir);
    const quotes = new Quotes(a.directory, Date.now, 2300, gate, store);
    return { quotes, store };
  };
  let app = open();
  t.after(() => {
    app.store.close();
    rmSync(dir, { recursive: true });
  });
  // Deliberately size the synthetic order to exactly one impression.
  app.quotes.reprice(a.operator, scope, 10000000);
  const offer = app.quotes.quote(a.campaign, { ...scope, net: 10000 });
  assert.equal(offer.impressions, 1);
  const input = { quoteId: offer.id, version: offer.version, key: "once" };
  const order = app.quotes.accept(a.finance, input);
  const spend = (request: string) =>
    app.quotes.consume(a.tenant, order.id, scope, request);
  assert.equal(await app.quotes.confirm(a.campaign, order.id), true);
  assert.equal(spend("first"), true);
  assert.equal(spend("extra"), false);
  app.store.close();
  app = open();
  assert.deepEqual(app.quotes.accept(a.finance, input), order);
  assert.deepEqual(app.quotes.payable(a.finance, order.id), order);
  assert.equal(await app.quotes.confirm(a.campaign, order.id), true);
  assert.equal(spend("first"), false);
  assert.equal(spend("extra"), false);
});

test("two connections share remaining slots and request IDs, legacy snapshots stay closed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-shared-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const a = companyFixture();
  let credit = 12300;
  const open = () => {
    const store = new OrderStore(a.directory, dir);
    t.after(() => store.close());
    return new Quotes(
      a.directory,
      Date.now,
      2300,
      { canCharge: () => true, summary: async () => ({ credit }) },
      store,
    );
  };
  const first = open();
  first.reprice(a.operator, scope, 5000000);
  const offer = first.quote(a.campaign, { ...scope, net: 10000 });
  assert.equal(offer.impressions, 2);
  const order = first.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "shared",
  });
  const spend = (q: Quotes, key: string) =>
    q.consume(a.tenant, order.id, scope, key);
  assert.ok(await first.confirm(a.campaign, order.id));
  assert.ok(spend(first, "one"));
  const second = open();
  credit = 0;
  assert.equal(await second.confirm(a.campaign, order.id), false);
  assert.equal(spend(second, "two"), false);
  credit = 12300;
  assert.ok(await second.confirm(a.campaign, order.id));
  assert.equal(spend(second, "one"), false);
  const db = new DatabaseSync(join(dir, "orders.sqlite"));
  t.after(() => db.close());
  db.exec(
    "CREATE TRIGGER stop_usage BEFORE INSERT ON order_usage BEGIN SELECT RAISE(ABORT,'offline'); END",
  );
  assert.throws(() => spend(second, "two"), /offline/);
  const pending = second.quote(a.campaign, { ...scope, net: 10000 });
  const input = {
    quoteId: pending.id,
    version: pending.version,
    key: "rollback",
  };
  assert.throws(() => second.accept(a.finance, input), /offline/);
  assert.equal(
    db.prepare("SELECT count(*) n FROM accepted_orders").get()?.n,
    1,
  );
  db.exec("DROP TRIGGER stop_usage");
  assert.ok(second.accept(a.finance, input));
  assert.ok(spend(second, "two"));
  assert.equal(spend(first, "three"), false);
  assert.throws(() => db.exec("DELETE FROM order_usage"), /immutable/);
  assert.throws(
    () => db.exec("UPDATE order_usage SET request_id='other'"),
    /immutable/,
  );
  const old = { ...order, id: "old", quote: { ...offer, id: "legacy" } };
  db.prepare(
    "INSERT INTO accepted_orders(id,tenant,request_key,quote_id,payload) VALUES(?,?,?,?,?)",
  ).run(old.id, a.tenant, "legacy", old.quote.id, JSON.stringify(old));
  const restored = open();
  credit = 0;
  assert.deepEqual(restored.order(a.finance, old.id), old);
  const provider = new SimProvider(dir, Date.now);
  t.after(() => provider.close());
  let registrations = 0;
  const checkout = new Checkout(
    restored,
    provider,
    { canCharge: () => true },
    async () => {
      registrations++;
    },
  );
  await assert.rejects(
    checkout.start(a.finance, { orderId: old.id, key: "legacy" }),
    /Quote refused/,
  );
  assert.equal(registrations, 0);
  assert.deepEqual(provider.all(), []);
  assert.throws(() => restored.payable(a.finance, old.id), /Quote refused/);
  credit = 12300;
  await assert.rejects(restored.confirm(a.campaign, old.id), /Quote refused/);
  assert.equal(restored.consume(a.tenant, old.id, scope, "new"), false);
});

test("a credit mismatch suspends activation without forgetting in-memory consumption", async () => {
  const a = companyFixture();
  let credit = 12300;
  const q = new Quotes(a.directory, Date.now, 2300, {
    canCharge: () => true,
    summary: async () => ({ credit }),
  });
  q.reprice(a.operator, scope, 5000000);
  const offer = q.quote(a.campaign, { ...scope, net: 10000 });
  const { id } = q.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "recheck",
  });
  const spend = (key: string) => q.consume(a.tenant, id, scope, key);
  assert.ok(await q.confirm(a.campaign, id));
  assert.ok(spend("one"));
  credit--;
  assert.equal(await q.confirm(a.campaign, id), false);
  assert.equal(spend("two"), false);
  credit++;
  assert.ok(await q.confirm(a.campaign, id));
  assert.equal(spend("one"), false);
  assert.ok(spend("two"));
  assert.equal(spend("three"), false);
});
