import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { compileBreaks } from "./breaks.mjs";
import { encodeCue } from "./scte.mjs";
import { createLedger } from "./live-ads.mjs";

const epoch = Date.UTC(2026, 0);
const clock = { startMs: epoch, pts: 2 ** 33 - 90000, segments: 6000 };
function input(i) {
  const pts = clock.pts + (i * 12 + 2) * 90000;
  const data = { id: i + 1, kind: i % 2 ? "splice_insert" : "time_signal" };
  const out = encodeCue({
    ...data,
    pts: pts % 2 ** 33,
    duration: 900000,
    direction: "OUT",
  });
  const inside = encodeCue({
    ...data,
    pts: (pts + 900000) % 2 ** 33,
    duration: 0,
    direction: "IN",
  });
  const arrivalMs = epoch + i * 12000;
  const copies = [
    { track: "A", section: out, arrivalMs },
    { track: "B", section: out, arrivalMs: arrivalMs + 20 },
  ];
  if (i % 4 !== 0)
    copies.push({ track: "B", section: inside, arrivalMs: arrivalMs + 11000 });
  if (i % 5 === 0)
    copies.push({ track: "A", section: out, arrivalMs: arrivalMs + 2001 });
  return copies;
}
test("1000 live breaks: redundant feeds, loss of IN, outage and recovery leave UTC and simulated ledger intact", () => {
  const packets = Array.from({ length: 1000 }, (_, i) => input(i)).flat();
  const { breaks, rejected } = compileBreaks(clock, packets);
  assert.deepEqual(rejected, { duplicate: 1000, late: 200 });
  assert.equal(breaks.length, 1000);
  const ledger = createLedger();
  let slate = 0,
    ads = 0;
  const log = breaks.map((b, i) => {
    const start = epoch + i * 12000 + 2000;
    assert.equal(b.startMs, start);
    assert.equal(b.endMs, start + 10000);
    assert.equal(b.tag.includes("SCTE35-IN="), i % 4 !== 0);
    assert.equal(b.tag.includes("END-DATE="), true);
    const durationMs = [10000, 6000, 12000, 0, 8000][i % 5];
    const decision = durationMs ? { id: "decision-" + i, durationMs } : null;
    const expected = [5, 3, 0, 0, 4][i % 5];
    const slots = ledger.fillBreak(b, decision);
    assert.equal(slots.length, 5);
    const entries = [];
    for (const [j, s] of slots.entries()) {
      assert.equal(s.startMs, start + j * 2000);
      assert.equal(s.endMs, start + (j + 1) * 2000);
      assert.equal(s.kind, j < expected ? "ad" : "slate");
      if (s.kind === "ad") ads++;
      else slate++;
      const entry = ledger.frame(b, s);
      if (entry) entries.push(entry);
      assert.equal(ledger.frame(b, s), null);
    }
    assert.equal(entries.length, expected ? 1 : 0);
    if (expected) assert.equal(entries[0].decisionId, decision.id);
    return {
      marker: b,
      decision,
      entries,
      programmeResumeMs: slots.at(-1).endMs,
    };
  });
  assert.equal(ads, 2400);
  assert.equal(slate, 2600);
  assert.equal(ledger.entries().length, 600);
  assert.equal(new Set(ledger.entries().map((x) => x.entryId)).size, 600);
  if (process.env.PP_BREAK_EVIDENCE === "1") {
    const dir = mkdtempSync(".local/breaks-");
    writeFileSync(
      dir + "/matrix.json",
      JSON.stringify({ clock, rejected, ads, slate, log }),
      { mode: 0o600 },
    );
    console.log(dir);
  }
});
