import test from "node:test";
import assert from "node:assert/strict";
import { guide, splice } from "./channel.mjs";
test("guide follows content across rollover", () => {
  assert.deepEqual(guide(44), { now: "Orbita III", next: "Orbita I" });
  assert.equal(guide(45).now, "Orbita I");
});
test("ad occupies five slots without timeline shift or restoring past ads", () => {
  const list = Array.from(
    { length: 15 },
    (_, i) => "#EXTINF:2,\nhttp://127.0.0.1:18921/film" + i + ".ts",
  ).join("\n");
  assert.equal(splice(list, false), list);
  const live = splice(list, true);
  assert.equal(live.match(/\/spot/g).length, 5);
  assert.equal(live.match(/EXTINF/g).length, 15);
  assert.ok(live.includes("/spot4.ts"));
});
test("an earlier cycle of the same slot stays unmodified", () => {
  const past = "#EXT-X-MEDIA-SEQUENCE:9\n#EXTINF:2,\n/film10.ts";
  assert.equal(splice(past, true, 10, 40), past);
});
test("next break is unique across wrap and gets a new decision after no fill", async () => {
  const { refresh } = await import("./channel.mjs");
  const v = { id: "test", breaks: new Map() };
  const calls = [];
  const reserve = async (b) => {
    calls.push(b.start);
    b.fill = calls.length > 1;
  };
  const list = (i) =>
    "#EXT-X-MEDIA-SEQUENCE:" + i + "\n#EXTINF:2,\n/film" + (i % 45) + ".ts";
  await Promise.all([
    refresh(v, list(38), reserve),
    refresh(v, list(38), reserve),
  ]);
  await refresh(v, list(39), reserve);
  await refresh(v, list(45), reserve);
  assert.deepEqual(calls, [40, 55]);
  assert.equal(v.breaks.get(55).fill, true);
});
test("expired holds cannot erase a published ad or reset the discontinuity count", async () => {
  const { windowFor } = await import("./channel.mjs");
  const v = {
    breaks: new Map([[10, { slot: 10, start: 10, fill: true, expired: true }]]),
  };
  const list = (i) =>
    "#EXT-X-MEDIA-SEQUENCE:" +
    i +
    "\n#EXT-X-DISCONTINUITY-SEQUENCE:3\n#EXTINF:2,\n/film" +
    i +
    ".ts";
  assert.match(windowFor(v, list(14)), /SEQUENCE:4\n#EXTINF:2,\n\/spot4/);
  assert.match(windowFor(v, list(16)), /DISCONTINUITY-SEQUENCE:5/);
  assert.match(windowFor(v, list(17)), /DISCONTINUITY-SEQUENCE:5/);
});
test("Eyevinn owns the loop boundary after slot 40", async () => {
  const { windowFor } = await import("./channel.mjs");
  const v = {
    breaks: new Map([[40, { slot: 40, start: 40, fill: true, expired: true }]]),
  };
  const list =
    "#EXT-X-MEDIA-SEQUENCE:45\n#EXT-X-DISCONTINUITY-SEQUENCE:1\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\n/film0.ts";
  assert.equal(windowFor(v, list), list.replace("SEQUENCE:1", "SEQUENCE:2"));
});
