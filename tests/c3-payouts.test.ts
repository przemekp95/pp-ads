import test from "node:test";
import assert from "node:assert/strict";
import { reconcilePayouts, type Movement } from "../apps/api/c1/payouts.js";
const day = "2026-03-27";
function sample() {
  function row(
    kind: Movement["kind"],
    amount: number,
    bucket: Movement["bucket"] = "available",
  ): Movement {
    return {
      id: kind,
      kind,
      amount,
      bucket,
      currency: "PLN",
      operationDay: "2026-03-26",
      settlementDay: day,
    };
  }
  const ledger = [
    row("capture", 12300, "pending"),
    row("release", 10000),
    row("refund", 1200),
    row("fee", 100),
    row("dispute", 200),
    row("adjustment", -50),
    row("payout", 7000),
  ];
  const payout = {
    id: "payout",
    currency: "PLN",
    amount: 7000,
    settlementDay: day,
  };
  return {
    day,
    owner: "finance",
    holidays: ["2026-03-30"],
    opening: { available: 100, pending: 500 },
    closing: { available: 1550, pending: 2800 },
    ledger,
    provider: structuredClone(ledger).reverse(),
    payouts: [{ ...payout }],
    bank: [{ ...payout }],
  };
}
test("daily settlement balances both buckets and matches payout to bank independently of order", () => {
  const input = sample();
  const result = reconcilePayouts(input);
  assert.equal(result.ok, true);
  assert.deepEqual(result.expected, { available: 1550, pending: 2800 });
  assert.equal(result.alert, null);
});
test("one grosz or cancelling differences block closure and assign the next business day", () => {
  for (const change of [
    (s) => s.closing.available++,
    (s) => {
      s.closing.pending--;
      s.closing.available++;
    },
    (s) => {
      s.provider[1].amount++;
      s.provider[2].amount++;
    },
    (s) => s.bank[0].amount--,
    (s) => s.payouts[0].amount++,
    (s) => (s.bank[0].id = "unknown"),
    (s) => s.payouts.pop(),
    (s) => s.bank.push(s.bank[0]),
    (s) => s.ledger.push(s.ledger[0]),
    (s) => (s.provider[0].operationDay = day),
    (s) => s.provider.pop(),
    (s) => (s.provider[0].currency = "EUR"),
    (s) => (s.bank[0].settlementDay = "2026-03-28"),
  ] as Array<(s: ReturnType<typeof sample>) => unknown>) {
    const input = sample();
    change(input);
    const result = reconcilePayouts(input);
    assert.equal(result.ok, false, String(change));
    assert.ok(result.issues.length);
    assert.deepEqual(result.alert, {
      team: "finance",
      owner: "finance",
      dueDay: "2026-03-31",
    });
  }
});
test("identical malformed sources cannot validate fractional, misdated or duplicate movements", () => {
  for (const patch of [
    { amount: 1.2 },
    { amount: 0 },
    { amount: -10 },
    { operationDay: "2026-02-29" },
    { operationDay: "2026-03-28" },
    { settlementDay: "2026-03-26" },
    { currency: "EUR" },
    { id: "fee" },
    { amount: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const input = sample();
    Object.assign(input.ledger[0], patch);
    input.provider = structuredClone(input.ledger);
    assert.equal(reconcilePayouts(input).ok, false);
  }
});
