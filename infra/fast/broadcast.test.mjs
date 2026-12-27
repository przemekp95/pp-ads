import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { statusLabel, streamPath } from "./broadcast-model.mjs";

test("operator navigation does not replace the live demo", async () => {
  const home = await readFile(new URL("index.html", import.meta.url), "utf8");
  for (const path of ["schedule", "broadcast", "control"])
    assert.ok(home.includes('href="/' + path + '"'));
  assert.match(home, /Watch live/);
});
test("four explicit output tracks only", () => {
  for (const t of ["r1a", "r1b", "r2a", "r2b"])
    assert.equal(streamPath(t), "/playout/" + t + "/index.m3u8");
  for (const t of ["r3a", "../r1a", "r1A", "r2b/..", null])
    assert.throws(() => streamPath(t));
});
test("unavailable status never appears as on air", () => {
  assert.equal(statusLabel("running"), "Emisja trwa");
  assert.equal(statusLabel("__proto__"), "Brak danych");
  assert.equal(statusLabel(null), "Brak danych");
});
import { resetPreview } from "./broadcast-model.mjs";
test("finish buffered segments and discard the player on restart", () => {
  assert.equal(resetPreview("run1", "run1", "ended"), false);
  assert.equal(resetPreview("run1", "run2", "running"), true);
  assert.equal(resetPreview("run1", "run1", "failed"), true);
});
