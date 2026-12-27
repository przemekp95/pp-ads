import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("isolated ABR job coalesces retries, validates both formats and rejects damaged output", async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), "abr-"));
  try {
    process.chdir(dir);
    const abr = await import("../apps/api/media/abr.js");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1920x1080:r=24:d=4.5",
      "-c:v",
      "libvpx-vp9",
      "-threads",
      "3",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-fflags",
      "+bitexact",
      "in.webm",
    ]);
    const source = await readFile("in.webm");
    const digest = createHash("sha256").update(source).digest("hex");
    const run = () => abr.enqueueAbr(digest, source);
    const [a, b] = await Promise.all([run(), run()]);
    assert.equal(a.jobId, b.jobId);
    assert.equal((await run()).jobId, a.jobId);
    assert.deepEqual(a.heights, [360, 540, 720, 1080]);
    assert.deepEqual(a.boundariesMs, [0, 2000, 4000]);
    assert.deepEqual(a.framesByFormat, {
      "master.m3u8": [108, 108, 108, 108],
      "manifest.mpd": [108, 108, 108, 108],
    });
    await abr.validatePublication(digest);
    if (process.env.SHAKA_PACKAGER) {
      const { readEncrypted } = await import("../apps/api/media/abr-key.js");
      const manifest = (await readEncrypted(digest, "manifest.mpd")).toString();
      assert.match(manifest, /<Accessibility[^>]*value="description"/);
      assert.match(manifest, /<Role[^>]*value="alternate"/);
      const file = "seg-0-1.m4s";
      const encrypted = await readEncrypted(digest, file);
      const target = join(".local/vod-encrypted", digest, file);
      await writeFile(target, "tampered");
      await assert.rejects(abr.validatePublication(digest), /VOD_INTEGRITY/);
      await writeFile(target, encrypted);
      await abr.validatePublication(digest);
    }
    await assert.rejects(abr.readAbr(digest, "../in.webm"));
    const segment = "chunk-stream1-00002.m4s";
    assert.ok((await abr.readAbr(digest, segment)).length);
    await writeFile(join(abr.abrDirectory(digest), segment), "bad");
    await assert.rejects(abr.readAbr(digest, segment));
    await assert.rejects(abr.validatePublication(digest));
  } finally {
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
});
