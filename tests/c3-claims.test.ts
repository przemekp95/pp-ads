import test from "node:test";
import assert from "node:assert/strict";
import { Claims } from "../apps/api/c1/claims.js";
import { companyFixture } from "../apps/api/c1/company.js";
import type { Payment } from "../apps/api/c1/payment-types.js";

const payment: Payment = {
  orderId: "order1",
  tenant: "alpha",
  amount: 12300,
  currency: "PLN",
  account: "pp",
  mode: "sandbox",
  provider: "sim",
  transactionId: "txn1",
  status: "paid",
};
const correction = {
  id: "PP/C.2026-1",
  orderId: "order1",
  tenant: "alpha",
  net: 8000,
  tax: 1840,
  gross: 9840,
};
const refund = {
  id: "r1",
  correctionId: correction.id,
  net: 8000,
  tax: 1840,
  gross: 9840,
};
const dispute = {
  id: "case1",
  deadline: 100000,
  amount: 12300,
  acceptanceId: "a1",
  deliveryIds: ["slot1"],
};
function setup() {
  const a = companyFixture();
  const b = companyFixture("beta", a.directory);
  let ms = 1000;
  const c = new Claims(a.directory, payment, () => ms);
  const snap = () => c.snapshot(a.finance);
  return {
    a,
    b,
    c,
    snap,
    advance: () => {
      ms = dispute.deadline;
    },
  };
}
test("Only a settled local PLN payment and trusted correction can reserve the unserved amount", () => {
  const { a, c, b, snap } = setup();
  for (const patch of [
    { status: "pending" as const },
    { currency: "EUR" },
    { mode: "live" },
    { amount: 1.5 },
    { provider: "other" },
    { account: "other" },
  ])
    assert.throws(
      () => new Claims(companyFixture().directory, { ...payment, ...patch }),
    );
  assert.throws(() => new Claims(a.directory, payment));
  assert.throws(() => c.refund(a.finance, refund));
  assert.throws(() =>
    c.registerCorrection({ ...correction, tenant: "beta" }, 9840),
  );
  assert.throws(() =>
    c.registerCorrection({ ...correction, orderId: "other" }, 9840),
  );
  assert.throws(() => c.registerCorrection(correction, 9839));
  c.registerCorrection(correction, 9840);
  c.registerCorrection(correction, 9840);
  assert.throws(() =>
    c.registerCorrection({ ...correction, id: "second" }, 12300),
  );
  assert.throws(() =>
    c.registerCorrection({ ...correction, id: "second" }, 9840),
  );
  assert.throws(() => c.refund(b.finance, refund));
  assert.throws(() => c.refund(a.finance, { ...refund, net: 8001, tax: 1839 }));
  const hijack = { ...refund, destination: "another" };
  assert.throws(() => c.refund(a.finance, hijack));
  assert.equal(snap().blocked, 0);
  c.refund(a.finance, refund);
  assert.equal(snap().available, 2460);
  assert.equal(snap().blocked, 9840);
  assert.equal(c.canServe(), false);
  assert.throws(() => c.refund(a.finance, { ...refund, id: "duplicate" }));
  assert.throws(() => c.approve(a.finance, "r1"));
  assert.throws(() => c.approve(b.refund, "r1"));
  assert.throws(() => c.confirm(a.operator, "r1", "succeeded"));
  c.approve(a.refund, "r1");
  c.approve(a.refund, "r1");
  assert.equal(snap().blocked, 9840);
  assert.throws(() => c.dispute(a.finance, { ...dispute, amount: 9840 }));
  assert.throws(() => c.confirm(b.operator, "r1", "succeeded"));
  c.confirm(a.operator, "r1", "succeeded");
  c.confirm(a.operator, "r1", "succeeded");
  assert.throws(() => c.confirm(a.operator, "r1", "failed"));
  const final = snap();
  assert.deepEqual(
    [final.available, final.refunded, final.blocked],
    [2460, 9840, 0],
  );
  assert.equal(final.entries.length, 1);
  assert.equal(final.refunds[0].transactionId, payment.transactionId);
  assert.notEqual(final.refunds[0].requestedBy, final.refunds[0].approvedBy);
  assert.throws(() => c.snapshot(b.finance));
});
test("concurrent partial refund requests cannot exceed payment, even on duplicate delivery", async () => {
  const { a, c, snap } = setup();
  const part = { net: 5000, tax: 1150, gross: 6150 };
  for (const id of ["A", "B"])
    c.registerCorrection({ ...correction, ...part, id }, 12300);
  const results = await Promise.allSettled(
    Array.from({ length: 100 }, async (_, i) =>
      c.refund(a.finance, {
        ...part,
        id: `r${i}`,
        correctionId: i % 2 ? "A" : "B",
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
  assert.deepEqual([snap().blocked, snap().available], [12300, 0]);
  for (const row of snap().refunds) {
    c.approve(a.refund, row.id);
    c.confirm(a.operator, row.id, "succeeded");
  }
  assert.deepEqual([snap().refunded, snap().available], [12300, 0]);
});
test("full failed refund stays on hold and reaches finance", () => {
  const { a, c, snap } = setup();
  const full = { net: 10000, tax: 2300, gross: 12300 };
  c.registerCorrection({ ...correction, ...full }, 12300);
  c.refund(a.finance, { ...refund, ...full });
  c.approve(a.refund, refund.id);
  c.confirm(a.operator, refund.id, "failed");
  assert.deepEqual(
    [snap().blocked, snap().refunded, snap().available],
    [12300, 0, 0],
  );
  assert.equal(snap().alerts[0].kind, "refund-failed");
  assert.equal(c.canServe(), false);
});
for (const outcome of ["won", "lost"] as const)
  test(`dispute ${outcome} protects evidence, deadline, result and fee`, () => {
    const { a, b, c, snap, advance } = setup();
    c.registerCorrection(correction, 9840);
    assert.throws(() => c.dispute(a.finance, { ...dispute, deliveryIds: [] }));
    assert.throws(() => c.dispute(a.finance, { ...dispute, deadline: 500 }));
    assert.throws(() => c.dispute(a.finance, { ...dispute, amount: 12301 }));
    const evidence = ["slot1"];
    c.dispute(a.finance, { ...dispute, deliveryIds: evidence });
    evidence[0] = "tampered";
    c.dispute(a.finance, dispute);
    assert.equal(snap().disputes[0].deliveryIds[0], "slot1");
    assert.equal(c.canServe(), false);
    assert.throws(() => c.refund(a.finance, refund));
    advance();
    assert.equal(snap().alerts[0].kind, "deadline");
    assert.throws(() => c.resolve(b.operator, dispute.id, outcome, 100));
    assert.throws(() => c.resolve(a.operator, dispute.id, outcome, -1));
    c.resolve(a.operator, dispute.id, outcome, 100);
    c.resolve(a.operator, dispute.id, outcome, 100);
    assert.throws(() => c.resolve(a.operator, dispute.id, outcome, 101));
    assert.throws(() =>
      c.resolve(
        a.operator,
        dispute.id,
        outcome === "won" ? "lost" : "won",
        100,
      ),
    );
    const final = snap();
    assert.deepEqual(
      final.entries.map((e) => [e.kind, e.amount]),
      [
        [outcome, 12300],
        ["fee", 100],
      ],
    );
    assert.equal(final.fees, 100);
    assert.equal(final.blocked, 0);
    assert.equal(final.lost, outcome === "lost" ? 12300 : 0);
    assert.equal(c.canServe(), outcome === "won");
    if (outcome === "lost") assert.throws(() => c.refund(a.finance, refund));
  });
test("an open dispute prevents consumption and a win releases it for the original order only", () => {
  const { a, c } = setup();
  let calls = 0;
  const scoped = c.guard({
    consume: () => {
      calls++;
      return true;
    },
  });
  const decide = (id: string) =>
    scoped.consume(
      "alpha",
      id,
      {
        placement: "pre-roll",
        format: "video",
        period: "day",
        targeting: "all",
      },
      "request",
    );
  c.dispute(a.finance, dispute);
  assert.equal(decide(payment.orderId), false);
  c.resolve(a.operator, dispute.id, "won", 0);
  assert.equal(decide("different"), false);
  assert.equal(decide(payment.orderId), true);
  assert.equal(calls, 1);
});
