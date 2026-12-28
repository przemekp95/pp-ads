import { createArchive, inventoryDecision } from "./archive.mjs";
import { makeReplayMedia } from "./replay-media.mjs";
import {
  readFileSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const day = 86400000,
  epoch = Date.UTC(2026, 0, 1);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/archive-");
const source = mkdtempSync(dir + "/clean-");
function run(region) {
  let now = epoch + 6000;
  const decisions = [];
  const archive = createArchive(
    region,
    () => now,
    (context) => {
      const decision = inventoryDecision(context, [
        { region, programId: "film", fromMs: epoch, untilMs: epoch + 7 * day },
      ]);
      decisions.push({ ...context, ...decision });
      return decision;
    },
  );
  function ingest(startMs, index) {
    archive.record({
      kind: "program",
      startMs,
      untilMs: epoch + 14 * day,
      programId: "film",
      rights: ["catchup", "dvr"],
      caption: "PP TV · " + index,
      bytes: readFileSync(source + "/" + index + ".ts"),
    });
  }
  for (let i = 0; i < 3; i++) ingest(epoch + i * 2000, i);
  now += day;
  for (let i = 0; i < 3; i++) ingest(epoch + day + i * 2000, 9 + i);
  const before = archive.index();
  assert.equal(before.length, 6);
  now = epoch + 7 * day + 6000;
  const retained = archive.index();
  assert.equal(retained.length, 3);
  assert.equal(archive.open("catchup", epoch), null);
  const replay = archive.open("catchup", epoch + day);
  const again = archive.open("catchup", epoch + day);
  assert.notEqual(replay.decisionId, again.decisionId);
  const playlist = archive.read(replay.playlist);
  const urls = playlist.split("\n").filter((l) => l.endsWith(".ts"));
  assert.equal(urls.length, 3);
  const matching = urls.map((url, i) => {
    const bytes = archive.read(url);
    const startMs = epoch + day + 2000 * i;
    assert.ok(
      playlist.includes(
        "#EXT-X-PROGRAM-DATE-TIME:" + new Date(startMs).toISOString(),
      ),
    );
    assert.ok(bytes.equals(readFileSync(source + "/" + (9 + i) + ".ts")));
    assert.equal(hash(bytes), retained[i].sha256);
    assert.ok(archive.read(replay.captions).includes("PP TV · " + (9 + i)));
    return { startMs, sha256: hash(bytes) };
  });
  now += day;
  archive.purge();
  assert.deepEqual(archive.index(), []);
  assert.equal(archive.open("catchup", epoch + day), null);
  for (const url of [...urls, replay.playlist, replay.captions])
    assert.equal(archive.read(url), null);
  assert.equal(decisions.length, 2);
  assert.equal(archive.deletions.length, 6);
  return {
    region,
    before,
    retained,
    matching,
    decisions,
    deletions: archive.deletions,
  };
}
try {
  makeReplayMedia(source);
  const proof = {
    synthetic: true,
    utcClockShift: true,
    node: process.version,
    platform: process.platform,
    base: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    files: Object.fromEntries(
      ["archive", "archive-proof", "replay-media"].map((name) => [
        name,
        hash(readFileSync(new URL(name + ".mjs", import.meta.url))),
      ]),
    ),
    regions: ["r1", "r2"].map(run),
  };
  writeFileSync(dir + "/proof.json", JSON.stringify(proof, null, 2), {
    mode: 0o600,
  });
  console.log(
    dir,
    "2 regions, per region 3 matched segments, 2 fresh no-fill decisions, 6 deletions, expired URLs rejected",
  );
} finally {
  rmSync(source, { recursive: true });
}
