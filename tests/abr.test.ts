import test from "node:test";
import assert from "node:assert/strict";
import * as abr from "../apps/api/media/abr.js";

test("ABR never scales above the decoded height", () => {
  assert.deepEqual(abr.ladder(539), [360]);
  assert.deepEqual(abr.ladder(720), [360, 540, 720]);
  assert.deepEqual(abr.ladder(1080), [360, 540, 720, 1080]);
  assert.throws(() => abr.ladder(240));
});
test("ABR rejects late segment keyframes and non-keyframe starts", () => {
  assert.deepEqual(abr.boundaries([0, 2, 4], 4500), [0, 2000, 4000]);
  assert.throws(() => abr.boundaries([0, 2.04167, 4], 4500));
  assert.throws(() => abr.boundaries([2, 4], 4500));
});
test("HLS segment durations match actual keyframes including a shorter tail", () => {
  const ok = "#EXT-X-TARGETDURATION:2\n#EXTINF:2.000000,\n#EXTINF:0.500000,";
  assert.doesNotThrow(() => abr.checkTiming(ok, [0, 2000], 2500));
  assert.throws(() =>
    abr.checkTiming(ok.replace("2.000", "2.100"), [0, 2000], 2500),
  );
  assert.throws(() =>
    abr.checkTiming(ok.replace(":2\n", ":1\n"), [0, 2000], 2500),
  );
});
