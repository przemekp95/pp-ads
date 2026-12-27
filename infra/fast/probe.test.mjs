import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { decode, compare } from "./probe.mjs";

const slot = { id: "one", startMs: 10000, endMs: 12000, kind: "live" };
const event = { ...slot, index: 0, track: "r1a", source: "A", issuedMs: 10000 };
const live = { picture: "A", sound: true };
test("compare all scheduled seconds, including absent output and >2s drift", () => {
  const check = (patch = {}, samples = [live, live]) =>
    compare(slot, { ...event, ...patch }, samples);
  assert.deepEqual(check(), ["ok", "ok"]);
  assert.deepEqual(check({ issuedMs: 12000 }), ["ok", "ok"]);
  assert.deepEqual(check({ issuedMs: 7999 }), ["drift", "drift"]);
  assert.deepEqual(check({ id: "old" }), ["epg", "epg"]);
  assert.deepEqual(check({}, [live]), ["ok", "missing"]);
  assert.deepEqual(
    check({}, [
      { picture: "B", sound: true },
      { picture: "slate", sound: true },
    ]),
    ["picture", "slate"],
  );
  assert.deepEqual(check({ source: "slate" }), ["picture", "picture"]);
  assert.deepEqual(
    check({ source: "slate" }, [{ picture: "slate", sound: false }]),
    ["audio", "missing"],
  );
});

test("decode actual audio and picture on both seconds", () => {
  const encode = (hz) =>
    spawnSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=320x180:r=24:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=d=2:r=48000:f=" + hz,
      "-af",
      "volume=0:enable='gte(t,0.95)'",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-c:a",
      "aac",
      "-f",
      "mpegts",
      "pipe:1",
    ]);
  const segment = encode(440);
  assert.equal(decode(encode(660).stdout)[0].sound, false);
  assert.equal(segment.status, 0, segment.stderr.toString());
  assert.deepEqual(decode(segment.stdout), [live, { ...live, sound: false }]);
  assert.deepEqual(decode(Buffer.from("invalid")), []);
});

test("chart and denominator follow EPG despite short broadcast", async () => {
  const { probe } = await import("./probe.mjs");
  const report = probe([slot], "r1a", [], "", () => {
    throw Error("unexpected read");
  });
  assert.equal(report.good, 0);
  assert.equal(report.total, 2);
  assert.equal(report.chart, "xx");
});

test("route archive clips first and final slots to requested UTC window", async () => {
  const { probe } = await import("./probe.mjs");
  const slots = [
    { ...slot, startMs: 8000 },
    { ...slot, id: "two", startMs: 12000, endMs: 16000 },
  ];
  const events = [
    event,
    {
      ...event,
      id: "two",
      startMs: 12000,
      endMs: 14000,
      index: 1,
      issuedMs: 12123,
    },
  ];
  const manifest =
    "#EXTM3U\n" +
    events
      .map(
        (e) =>
          "#EXT-X-PROGRAM-DATE-TIME:" +
          new Date(e.startMs).toISOString() +
          "\n#EXTINF:2.000,\n" +
          e.index +
          ".ts\n",
      )
      .join("#EXT-X-DISCONTINUITY\n") +
    "#EXT-X-ENDLIST\n";
  const check = (window) =>
    probe(slots, "r1a", events, manifest, () => null, window);
  const report = check({ fromMs: 10000, maxSegments: 2 });
  assert.equal(report.total, 4);
  assert.equal(report.aligned, true);
  assert.deepEqual(
    report.rows.map((r) => [r.id, r.driftMs, r.verdict[0]]),
    [
      ["one", 0, "missing"],
      ["two", 123, "missing"],
    ],
  );
  assert.throws(() => check({ fromMs: 9000, maxSegments: 2 }));
  assert.throws(() => check({ fromMs: 10000, maxSegments: 4 }));
});
