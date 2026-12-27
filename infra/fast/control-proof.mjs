import {
  mkdtempSync,
  mkdirSync,
  unlinkSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import assert from "node:assert/strict";
import { createControl } from "./control.mjs";
import { approve } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
import { decode } from "./probe.mjs";

mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/control-proof-");
console.log(dir);
const plan = approve({
  startMs: Math.ceil(Date.now() / 1000) * 1000 + 1000,
  items: [{ asset: "studio", seconds: 120 }],
});
const c = createControl({ log: dir + "/operator.jsonl" });
const trials = [];
const expected = ["A", "B", "B", "A", "slate", "slate", "A", "slate", "slate"];
let injected;
const events = await runPlayout({
  dir,
  plan,
  maxSegments: expected.length * 3,
  beforeSelect: async (sample) => {
    const i = sample.index % expected.length;
    injected = Date.now();
    if (i === 1 || i === 4) unlinkSync(dir + "/inputs/A.ts");
    if (i === 3 || i === 4) unlinkSync(dir + "/inputs/B.ts");
    await c.sample(sample);
    if (i === 7) {
      // Only r1a takes this input after the check. FFmpeg must fail and use the emergency clip.
      unlinkSync(dir + "/inputs/B.ts");
    }
    if (i === 6 || (i === 0 && sample.index > 0)) {
      assert.equal(c.select(), "slate");
      c.switchTo("A");
    }
  },
  select: ({ track, index }) =>
    index % expected.length === 7 && track === "r1a" ? "B" : c.select(),
  onFault: c.fault,
  onEvents: (rows) => {
    const { index, source } = rows[0];
    const phase = index % expected.length;
    assert.equal(source, expected[phase]);
    const fault = { 1: "A", 3: "B", 4: "both", 7: "encoder" }[phase];
    if (!fault) return;
    const ms = Math.max(...rows.map((r) => r.issuedMs)) - injected;
    assert.ok(ms >= 0 && ms <= (source === "slate" ? 15000 : 10000));
    assert.equal(c.select(), source);
    trials.push({ index, fault, source, ms, alarms: c.snapshot().alarms });
  },
});
for (const { track, index, source } of events) {
  const samples = decode(
    readFileSync(dir + "/" + track + "/" + index + ".ts"),
    index,
  );
  assert.deepEqual(samples, Array(2).fill({ picture: source, sound: true }));
}
assert.equal(trials.length, 12);
writeFileSync(dir + "/trials.json", JSON.stringify(trials));
console.log(JSON.stringify({ tracks: 4, decoded: events.length, trials }));
