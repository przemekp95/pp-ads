import assert from "node:assert/strict";
import test from "node:test";
import { rollupWindow } from "../apps/api/ads/reporting.js";

test("refresh bounds one UTC day, rejecting normalized or ambiguous dates", () => {
  assert.deepEqual(rollupWindow("2024-02-29"), {
    startMs: 1709164800000,
    endMs: 1709251200000,
  });
  for (const day of ["2025-02-29", "2024-01-01T10:00", "2024-1-2"])
    assert.throws(() => rollupWindow(day));
});
