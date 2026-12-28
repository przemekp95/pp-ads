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
test("provider timeout survives reopening both stores and prices without restoring coverage", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-recovery-"));
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  let now = Date.now();
  const gate = {
    canCharge: () => true,
    summary: async () => ({ credit: 12300 }),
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
  app.provider.settle(retries[0].transactionId, "paid");
  await assert.rejects(
    app.quotes.confirm(a.campaign, order.id),
    /Quote refused/,
  );
  assert.equal(
    app.quotes.consume(a.tenant, order.id, scope, "after-payment"),
    false,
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
  await assert.rejects(
    app.quotes.confirm(a.campaign, order.id),
    /Quote refused/,
  );
  assert.equal(spend("first"), false);
  assert.equal(spend("extra"), false);
});
