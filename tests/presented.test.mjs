import test from "node:test";
import assert from "node:assert/strict";
import { checkBreak } from "./presented.mjs";
const timeline = Array.from({ length: 121 }, (_, i) => ({
  t: i / 10,
  at: i * 100,
  blue: i >= 10 && i < 110 ? 88 : 39,
}));
test("independently sample the visible spot and return across both discontinuities", () => {
  assert.equal(checkBreak(timeline).spotSeconds, 10);
  for (const invalid of [
    timeline.slice(10),
    timeline.slice(0, 110),
    timeline.map((f) => ({ ...f, blue: 39 })),
    timeline.filter((f) => f.t < 4 || f.t > 7),
    timeline.map((f, i) => (i === 80 ? { ...f, t: 0 } : f)),
    timeline.map((f, i) => (i === 80 ? { ...f, blue: 39 } : f)),
    timeline.map((f, i) => (i > 50 ? { ...f, at: f.at + 3000 } : f)),
  ])
    assert.throws(() => checkBreak(invalid));
});
