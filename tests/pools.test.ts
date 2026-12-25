import { test } from "node:test";
import assert from "node:assert/strict";
import { poolIndex } from "../apps/api/ads/pools.js";
test("stable routing covers eight lanes", () => {
  const sessions = Array.from({ length: 512 }, (_, i) => String(i));
  assert.equal(new Set(sessions.map((id) => poolIndex(id))).size, 8);
  for (const id of sessions) assert.ok(poolIndex(id) >= 0 && poolIndex(id) < 8);
});
test("fixed routing vectors survive process restarts", () => {
  assert.equal(poolIndex("abc"), 2);
  assert.equal(poolIndex(""), 3);
});
test("routes every lane for larger fixtures", () => {
  for (const size of [16, 32]) {
    const slots = Array.from({ length: 1024 }, (_, i) =>
      poolIndex(String(i), size),
    );
    assert.equal(new Set(slots).size, size);
    assert.ok(slots.every((x) => x >= 0 && x < size));
  }
  assert.throws(() => poolIndex("x", 12));
});
