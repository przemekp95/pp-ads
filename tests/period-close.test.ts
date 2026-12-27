import { randomBytes, randomUUID, createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import * as finance from "../apps/api/ads/period-close.js";
const key = randomBytes(32).toString("hex");
const campaign = randomUUID(),
  occurrence = randomUUID(),
  day = "2026-03-29";
test("close only reconciled balances after full 48h, including spring DST change", () => {
  const end = Date.parse("2026-03-31T22:00Z");
  assert.throws(() => finance.requireClose(day, end - 1, true));
  assert.throws(() => finance.requireClose(day, end, false));
  assert.doesNotThrow(() => finance.requireClose(day, end, true));
});
test("independent approval binds the reason, original debit, occurrence and day", () => {
  const data = {
    campaign,
    day,
    occurrence,
    reason: "wrong campaign",
    debit: 20000,
  };
  const signature = createHmac("sha256", key)
    .update(
      JSON.stringify([campaign, day, occurrence, data.reason, data.debit]),
    )
    .digest("hex");
  assert.equal(finance.approvedReversal(data, signature, key), -20000);
  for (const patch of [
    { reason: "" },
    { reason: "wrong amount" },
    { day: "2026-03-30" },
    { debit: 1 },
    { occurrence: randomUUID() },
  ])
    assert.throws(() =>
      finance.approvedReversal({ ...data, ...patch }, signature, key),
    );
});
test("official statement uses frozen snapshot and signed corrections", async () => {
  const statement = await finance.closedStatement(
    {
      execute: async () => ({
        rows: [[1234, "snapshot", "sha", "signature", 40000, -20000]],
      }),
    } as unknown as import("oracledb").Connection,
    campaign,
    day,
  );
  assert.deepEqual(statement, {
    campaign,
    day,
    closedAt: 1234,
    csv: "snapshot",
    sha256: "sha",
    signature: "signature",
    debit: 40000,
    corrections: -20000,
    net: 20000,
  });
});
