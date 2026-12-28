import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeCue } from "./scte.mjs";
import { compileBreaks } from "./breaks.mjs";

const startMs = Date.UTC(2026, 0);
const pts = 2 ** 33 - 180000;
const clock = { startMs, pts, segments: 80 };
function at(
  id,
  seconds,
  direction = "OUT",
  track = "A",
  arrival = seconds,
  duration = 10,
) {
  const section = encodeCue({
    id,
    kind: "time_signal",
    direction,
    pts: (pts + seconds * 90000) % 2 ** 33,
    duration: direction === "OUT" ? duration * 90000 : 0,
  });
  return { track, section, arrivalMs: startMs + arrival * 1000 };
}
test("A/B duplicates, early return, collision, delayed copies and missing IN across wrap", () => {
  const r = compileBreaks(clock, [
    at(1, 2),
    at(1, 2, "OUT", "B"),
    at(2, 4),
    at(1, 6, "IN", "B"),
    at(1, 2, "OUT", "A", 7),
    at(3, 8),
    at(3, 12, "IN", "B", 13),
    at(4, 18),
  ]);
  assert.deepEqual(
    r.breaks.map((b) => [
      (b.startMs - startMs) / 1000,
      (b.endMs - startMs) / 1000,
    ]),
    [
      [2, 6],
      [8, 18],
      [18, 28],
    ],
  );
  assert.match(r.breaks[0].tag, /SCTE35-IN=/);
  assert.doesNotMatch(r.breaks[1].tag, /SCTE35-IN=/);
  assert.deepEqual(r.rejected, { duplicate: 1, overlap: 1, late: 2 });
});
test("untrusted sections, off-grid, beyond window or 120 seconds never replace programme", () => {
  const invalid = at(1, 2);
  invalid.section[8] ^= 1;
  const r = compileBreaks(clock, [
    invalid,
    at(2, 3),
    at(3, 8, "OUT", "A", 7, 122),
    at(4, 158),
    at(5, 20, "IN"),
  ]);
  assert.equal(r.breaks.length, 0);
  assert.equal(
    Object.values(r.rejected).reduce((a, b) => a + b),
    5,
  );
  assert.throws(() => compileBreaks({ ...clock, segments: 0 }, []));
});
test("wrong IN never ends another event and both feeds may reuse an ID later", () => {
  const r = compileBreaks(clock, [
    at(7, 2),
    at(99, 4, "IN"),
    at(7, 16, "OUT", "B"),
  ]);
  assert.equal(r.breaks.length, 2);
  assert.equal(r.breaks[0].endMs, startMs + 12000);
  assert.notEqual(r.breaks[0].id, r.breaks[1].id);
});
test("conflicting A/B duration or identity preserves clean programme in either arrival order", () => {
  const a = at(2, 2, "OUT", "A", 0, 120);
  for (const b of [at(2, 2, "OUT", "B", 0, 2), at(3, 2, "OUT", "B", 0, 120)]) {
    for (const pair of [
      [a, b],
      [b, a],
    ])
      assert.deepEqual(compileBreaks(clock, pair), {
        breaks: [],
        rejected: { conflict: 2 },
      });
  }
});
