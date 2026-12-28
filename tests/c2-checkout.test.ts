import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companyFixture } from "../apps/api/c1/company.js";
import { Quotes } from "../apps/api/c1/quotes.js";
import { Checkout, SimProvider } from "../apps/api/c1/checkout.js";
import type { PayOrder } from "../apps/api/c1/payment-types.js";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "c2-checkout-"));
  const a = companyFixture();
  const b = companyFixture("beta", a.directory);
  let ms = Date.UTC(2026, 0);
  const now = () => ms;
  let allowed = true;
  const gate = { canCharge: () => allowed };
  const quotes = new Quotes(a.directory, now, 2300, gate);
  const make = (key: string) => {
    const quote = quotes.quote(a.campaign, {
      placement: "pre-roll",
      format: "video",
      period: "day",
      targeting: "all",
      net: 10000,
    });
    return quotes.accept(a.finance, {
      quoteId: quote.id,
      version: quote.version,
      key,
    });
  };
  const order = make("first");
  const registrations: PayOrder[] = [];
  const register = async (order: PayOrder) => {
    registrations.push(order);
  };
  const provider = new SimProvider(dir, now);
  t.after(() => {
    provider.close();
    rmSync(dir, { recursive: true });
  });
  const checkout = new Checkout(quotes, provider, gate, register);
  const input = { orderId: order.id, key: "request_1" };
  return {
    dir,
    now,
    a,
    b,
    provider,
    gate,
    quotes,
    make,
    order,
    checkout,
    register,
    registrations,
    input,
    advance: (delta: number) => {
      ms += delta;
    },
    stop: () => {
      allowed = false;
    },
  };
}
test("C2 checkout accepts only server gross, tenant and finance role; browser remains pending", async (t) => {
  const { a, b, checkout, input, registrations, provider } = setup(t);
  for (const session of [a.campaign, a.reader, b.finance])
    await assert.rejects(checkout.start(session, input));
  for (const extra of [
    { amount: 1 },
    { tenant: "beta" },
    { card: "unexpected" },
    { currency: "EUR" },
    { mode: "live" },
    { key: "" },
  ]) {
    await assert.rejects(checkout.start(a.finance, { ...input, ...extra }));
  }
  assert.equal(registrations.length, 0);
  const response = await checkout.start(a.finance, input);
  assert.deepEqual(registrations, [
    { orderId: input.orderId, tenant: a.tenant, amount: 12300 },
  ]);
  assert.deepEqual(response, {
    orderId: input.orderId,
    transactionId: response.transactionId,
    url: `https://sim.invalid/checkout/${response.transactionId}`,
    status: "pending",
  });
  assert.deepEqual(provider.payment(response.transactionId), {
    ...registrations[0],
    transactionId: response.transactionId,
    currency: "PLN",
    account: "pp",
    provider: "sim",
    mode: "sandbox",
    status: "pending",
  });
  provider.settle(response.transactionId, "paid");
  assert.deepEqual(checkout.returned(a.finance, input.orderId), {
    orderId: input.orderId,
    status: "pending",
  });
  assert.throws(() => checkout.returned(b.finance, input.orderId));
  await assert.rejects(checkout.start(a.finance, input));
  assert.throws(() => provider.settle(response.transactionId, "failed"));
});
test("lost ACK, key expiry, provider restart and concurrent retries preserve transaction ID", async (t) => {
  const {
    a,
    checkout,
    input,
    provider,
    now,
    dir,
    advance,
    quotes,
    gate,
    register,
  } = setup(t);
  provider.loseNextReply();
  await assert.rejects(checkout.start(a.finance, input), /timeout/i);
  const original = provider.lookup(input.orderId);
  assert.ok(original);
  provider.close();
  advance(61000);
  const reopened = new SimProvider(dir, now);
  try {
    const retry = new Checkout(quotes, reopened, gate, register);
    const responses = await Promise.all(
      Array.from({ length: 100 }, () => retry.start(a.finance, input)),
    );
    assert.deepEqual(
      new Set(responses.map((r) => r.transactionId)),
      new Set([original.transactionId]),
    );
    assert.deepEqual(reopened.lookup(input.orderId), original);
  } finally {
    reopened.close();
  }
});
test("keys cannot be rebound while live and closed gate blocks work across await", async (t) => {
  const { a, quotes, checkout, input, provider, gate, make, stop } = setup(t);
  const other = make("second");
  await checkout.start(a.finance, input);
  await assert.rejects(
    checkout.start(a.finance, { ...input, orderId: other.id }),
  );
  const blocked = new Checkout(quotes, provider, gate, async () => stop());
  await assert.rejects(
    blocked.start(a.finance, { orderId: other.id, key: "other" }),
  );
  assert.equal(provider.lookup(other.id), undefined);
  await assert.rejects(checkout.start(a.finance, input));
});
test("registration failure, order expiry and revocation before provider call fail closed", async (t) => {
  const { a, quotes, checkout, input, provider, gate, advance } = setup(t);
  const reject = new Checkout(quotes, provider, gate, async () => {
    throw Error("registration");
  });
  await assert.rejects(reject.start(a.finance, input), /registration/);
  const revoked = new Checkout(quotes, provider, gate, async () =>
    a.directory.remove(
      a.owner,
      a.directory.authorize(a.finance, "finance").user,
    ),
  );
  await assert.rejects(revoked.start(a.finance, input));
  advance(86400000);
  await assert.rejects(checkout.start(a.owner, input));
  assert.equal(provider.lookup(input.orderId), undefined);
});
test("operator scan includes every status even with order lookup unavailable", async (t) => {
  const { provider, checkout, make, a, input } = setup(t);
  assert.deepEqual(provider.all(), []);
  const ids = [input.orderId, make("second").id, make("third").id];
  const sessions = await Promise.all(
    ids.map((orderId) => checkout.start(a.finance, { orderId, key: orderId })),
  );
  provider.settle(sessions[0].transactionId, "paid");
  provider.settle(sessions[2].transactionId, "failed");
  t.mock.method(provider, "lookup", () => {
    throw Error("per-order lookup");
  });
  const scan = provider.all();
  assert.deepEqual(
    scan.map((p) => p.orderId),
    [...ids].sort(),
  );
  assert.deepEqual(scan.map((p) => p.status).sort(), [
    "failed",
    "paid",
    "pending",
  ]);
});
test("rollback bars new orders but allows exact replay of prior acceptance", (t) => {
  const { a, quotes, order, make, stop } = setup(t);
  stop();
  assert.throws(() => make("blocked"));
  assert.equal(
    quotes.accept(a.finance, {
      quoteId: order.quote.id,
      version: order.quote.version,
      key: "first",
    }),
    order,
  );
});

test("C2 refuses manual grants and uses only matching confirmed credit", async () => {
  const a = companyFixture();
  let credit = 0;
  const q: Quotes = new Quotes(a.directory, Date.now, 2300, {
    canCharge: () => true,
    summary: async (id) => {
      assert.equal(id, order.id);
      return { credit };
    },
  });
  const scope = {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
  } as const;
  const quote = q.quote(a.campaign, { ...scope, net: 10000 });
  const order = q.accept(a.finance, {
    quoteId: quote.id,
    version: quote.version,
    key: "once",
  });
  assert.throws(() => q.cover(a.operator, order.id, quote.gross));
  for (credit of [0, 1, quote.gross + 1])
    assert.equal(await q.confirm(a.campaign, order.id), false);
  assert.equal(q.consume(a.tenant, order.id, scope, "one"), false);
  credit = quote.gross;
  assert.equal(await q.confirm(a.campaign, order.id), true);
  assert.equal(q.consume(a.tenant, order.id, scope, "one"), true);
  assert.equal(await q.confirm(a.campaign, order.id), true);
  assert.equal(q.consume(a.tenant, order.id, scope, "one"), false);
});

test("checkout rejects a mismatched provider response and only projects the local hosted URL", async (t) => {
  const { a, input, gate, quotes, register, order } = setup(t);
  const valid = {
    tenant: a.tenant,
    orderId: order.id,
    amount: 12300,
    transactionId: "test-session",
    status: "pending",
    account: "pp",
    mode: "sandbox",
    currency: "PLN",
    provider: "sim",
  } as const;
  const run = (
    patch: Partial<import("../apps/api/c1/payment-types.js").Payment> & {
      url?: string;
    },
  ) => {
    const adapter = { open: () => ({ ...valid, ...patch }) };
    return new Checkout(quotes, adapter, gate, register).start(
      a.finance,
      input,
    );
  };
  for (const patch of [
    { tenant: "beta" },
    { orderId: "another" },
    { amount: 1 },
    { transactionId: "../other" },
    { status: "paid" as const },
    { status: "failed" as const },
    { provider: "other" },
    { account: "other" },
    { mode: "live" },
    { currency: "EUR" },
  ])
    await assert.rejects(run(patch), /Checkout refused/);
  assert.deepEqual(await run({ url: "https://other.invalid/checkout" }), {
    orderId: order.id,
    transactionId: valid.transactionId,
    status: "pending",
    url: "https://sim.invalid/checkout/test-session",
  });
});
