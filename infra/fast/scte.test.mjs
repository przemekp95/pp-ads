import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeCue, decodeCue, dateRange } from "./scte.mjs";
const wrap = 2 ** 33;
const startMs = Date.UTC(2026, 0);
const cue = {
  id: 123,
  kind: "splice_insert",
  direction: "OUT",
  pts: 90000,
  duration: 900000,
};
const close = { ...cue, direction: "IN", pts: 990000, duration: 0 };
test("GStreamer 1.28.2 splice_out_new and splice_in_new, PID 0x123", () => {
  assert.deepEqual(
    decodeCue(
      Buffer.from(
        "fc302500000000000000fff014050000007b7feff200015f907e000dbba0000000000000317c740d",
        "hex",
      ),
    ),
    cue,
  );
  assert.deepEqual(
    decodeCue(
      Buffer.from(
        "fc302000000000000000fff00f050000007b7f4ff2000f1b300000000000006f3544c6",
        "hex",
      ),
    ),
    close,
  );
});
for (const kind of ["splice_insert", "time_signal"]) {
  test(
    kind +
      " pairs across PTS wrap, emits original sections and closes by clock",
    () => {
      const first = { ...cue, kind, id: 0xffffffff, pts: wrap - 90000 },
        last = { ...close, kind, id: first.id, pts: 810000 };
      const out = encodeCue(first),
        inside = encodeCue(last);
      assert.deepEqual(decodeCue(out), first);
      assert.deepEqual(decodeCue(inside), last);
      const tag = dateRange({ out, inside, startMs, endMs: startMs + 10000 });
      assert.ok(
        tag.startsWith('#EXT-X-DATERANGE:ID="pp-4294967295-' + startMs + '"'),
      );
      assert.ok(tag.includes('START-DATE="2026-01-01T00:00:00.000Z"'));
      assert.ok(tag.includes('END-DATE="2026-01-01T00:00:10.000Z"'));
      assert.ok(
        tag.includes("SCTE35-OUT=0x" + out.toString("hex").toUpperCase()),
      );
      assert.ok(
        tag.includes("SCTE35-IN=0x" + inside.toString("hex").toUpperCase()),
      );
      const open = dateRange({ out, startMs });
      assert.match(open, /PLANNED-DURATION=10.000/);
      assert.doesNotMatch(open, /END-DATE|SCTE35-IN/);
      const capped = dateRange({ out, startMs, endMs: startMs + 6000 });
      assert.doesNotMatch(capped, /SCTE35-IN/);
      assert.match(capped, /,DURATION=6.000/);
      assert.throws(() =>
        dateRange({ out, inside, startMs, endMs: startMs + 9000 }),
      );
      assert.throws(() => dateRange({ out, startMs, endMs: startMs + 11000 }));
      assert.throws(() =>
        dateRange({
          out,
          inside: encodeCue({ ...last, id: 2 }),
          startMs,
          endMs: startMs + 10000,
        }),
      );
    },
  );
  test(
    kind +
      " rejects invalid values, every single-bit flip and every truncation",
    () => {
      for (const patch of [
        { id: 2 ** 32 },
        { pts: wrap },
        { duration: 0 },
        { duration: wrap },
        { duration: -1 },
        { direction: "IN" },
        { kind: "other" },
        { pts: 0.1 },
      ])
        assert.throws(() => encodeCue({ ...cue, kind, ...patch }));
      const buf = encodeCue({ ...cue, kind });
      for (let i = 0; i < buf.length; i++) {
        assert.throws(() => decodeCue(buf.subarray(0, i)));
        for (let j = 0; j < 8; j++) {
          const bad = Buffer.from(buf);
          bad[i] ^= 1 << j;
          assert.throws(() => decodeCue(bad));
        }
      }
    },
  );
}
test("PTS adjustment across wrap and semantic errors despite valid MPEG CRC", () => {
  // CRC computed separately via polynomial long division.
  const fromHex = (s) => Buffer.from(s, "hex");
  const adjusted = fromHex(
    "fc302e00000000000100fff00506ffffffffff00180216435545490000007b7fff00000dbba0000034010100007889623d",
  );
  assert.deepEqual(decodeCue(adjusted), {
    ...cue,
    kind: "time_signal",
    pts: 0,
  });
  for (const section of [
    "fc302e00000000000100fff00506ffffffffff00180216435545490000007bffff00000dbba000003401010000160e9284",
    "fc302e00000000000100fff00506ffffffffff00180216435545490000007b7fff00000dbba000003501010000318405b0",
    "fc303d00000000000000fff014050000007b7feffe00015f90fe000dbba00000000000180216435545490000007c7fff00000dbba000003401010000c0ebb59d",
  ])
    assert.throws(() => decodeCue(fromHex(section)));
});
