import test from "node:test";
import assert from "node:assert/strict";
import { windowFor, verifySwitch } from "./r65-media.mjs";
test("reject late splice without asking Ads", () => {
  assert.equal(windowFor(1, 2000, 2001), undefined);
  assert.equal(windowFor(1, 2000, 2000).endMs, 12000);
});
test("no hiding slow or missing output behind the first healthy track", () => {
  const tracks = ["r1a", "r1b", "r2a", "r2b"].map((track) => ({
    track,
    source: "B",
    issuedMs: 10001,
  }));
  assert.equal(verifySwitch(tracks, "B", 1), 10000);
  assert.throws(() => verifySwitch(tracks, "B", 0));
  assert.throws(() => verifySwitch(tracks.slice(1), "B", 1));
  assert.throws(() => verifySwitch([...tracks.slice(1), tracks[1]], "B", 1));
});
import { reconcile } from "./r65-audit.mjs";
test("reject duplicate charges, mismatched occurrence, held funds or missing receipt", () => {
  const paid = ["a", "b"];
  const rows = [
    ["a", "spent", 20000],
    ["b", "spent", 20000],
  ];
  const report = {
    holds: 2,
    count: 2,
    settlements: 2,
    spentMicros: 40000,
    reconciled: true,
  };
  reconcile(paid, rows, report, [6, 6]);
  for (const bad of [
    [rows[0], rows[0]],
    [rows[0], ["c", "spent", 20000]],
    [rows[0], ["b", "held", 0]],
  ])
    assert.throws(() => reconcile(paid, bad, report, [6, 6]));
  assert.throws(() => reconcile(paid, rows, report, [6, 5]));
});
