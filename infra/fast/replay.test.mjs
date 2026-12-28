import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { makeReplayMedia } from "./replay-media.mjs";
test("twelve distinct clean video fragments are 2 s each", (t) => {
  const dir = mkdtempSync(tmpdir() + "/replay-");
  t.after(() => rmSync(dir, { recursive: true }));
  makeReplayMedia(dir);
  const seen = new Set();
  for (let n = 0; n < 12; n++) {
    const file = dir + "/" + n + ".ts";
    const result = execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ]);
    assert.equal(Number(result), 2);
    seen.add(readFileSync(file).toString("base64"));
  }
  assert.equal(seen.size, 12);
});
test("report removes session capabilities and query strings", async () => {
  const { sanitize } = await import("./replay-report.mjs");
  const path =
    "/archive/r1/84ee5211-0ef2-499b-8518-76345a56f0b3/0.ts?token=hidden";
  assert.equal(sanitize(path), "/archive/r1/redacted/0.ts");
});
test("partial playback reports do not pass", async () => {
  const { verifyReplay } = await import("./replay-report.mjs");
  assert.throws(() => verifyReplay({ plays: [], trace: [] }), /trial count/);
});
