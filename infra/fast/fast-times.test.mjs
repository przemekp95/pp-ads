import test from "node:test";
import assert from "node:assert/strict";
import { viewerTimings } from "./fast-times-model.mjs";

const trials = [
  { index: 4, source: "B", fault: "A", injected: 10000, published: 10400 },
  {
    index: 5,
    source: "slate",
    fault: "both",
    injected: 12000,
    published: 12400,
  },
];
const frames = [
  { media: 6, display: 18000, rgb: [251, 0, 0] },
  { media: 8.03, display: 20000, rgb: [253, 254, 0] },
  { media: 10.04, display: 22000, rgb: [128, 129, 128] },
];
test("measure first rendered transition at the intended segment, inclusive thresholds", () => {
  assert.deepEqual(
    viewerTimings(trials, frames).map((t) => t.viewerMs),
    [10000, 10000],
  );
  assert.equal(
    viewerTimings(trials, [
      ...frames.slice(0, 2),
      { ...frames[2], display: 27000 },
    ])[1].viewerMs,
    15000,
  );
});
test("reject missed segment, stale previous color, wrong order, early or late display", () => {
  for (const patch of [
    { media: 9.99 },
    { media: 10.1 },
    { display: 10399 },
    { display: 20001 },
    { rgb: [250, 0, 0] },
    { rgb: [0, 0, 0] },
  ])
    assert.throws(() =>
      viewerTimings(trials, [frames[0], { ...frames[1], ...patch }, frames[2]]),
    );
  assert.throws(() =>
    viewerTimings(trials, [
      { ...frames[0], rgb: [128, 128, 128] },
      ...frames.slice(1),
    ]),
  );
  assert.throws(() => viewerTimings(trials, frames.slice(1)));
  assert.throws(() => viewerTimings(trials, frames.slice(0, 2)));
});
