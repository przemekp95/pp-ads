import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { encode } from "../apps/api/media/abr-encode.ts";

export async function encodeSource(dir) {
  execFileSync("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=960x540:r=24:d=24",
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-threads",
    "2",
    "-g",
    "48",
    "source.webm",
  ]);
  const result = await encode(dir, await readFile("source.webm"));
  assert.deepEqual(result.heights, [360, 540]);
}

// The production encoder uses no B frames. Check the first decode timestamp
// in each encrypted fragment without touching the encrypted sample data.
function tick(bytes, box, offset0, offset1) {
  const start = bytes.indexOf(box);
  assert.ok(start >= 4, box);
  const version = bytes[start + 4];
  assert.ok(version === 0 || version === 1);
  const offset = start + (version ? offset1 : offset0);
  return version === 1 && box === "tfdt"
    ? Number(bytes.readBigUInt64BE(offset))
    : bytes.readUInt32BE(offset);
}
export async function checkTiming(read) {
  const mpd = (await read("manifest.mpd")).toString();
  assert.ok(mpd.includes('type="static"'), "VOD requires static MPD");
  let maxAudioMs = 0;
  const video = [];
  for (let stream = 0; stream < 5; stream++) {
    const init = await read(`init-${stream}.mp4`);
    const scale = tick(init, "mdhd", 16, 24);
    assert.ok(scale > 0);
    for (let n = 1; n <= 12; n++) {
      const start =
        tick(await read(`seg-${stream}-${n}.m4s`), "tfdt", 8, 8) / scale;
      if (stream === 0) video.push(start);
      if (stream < 2) assert.equal(start, (n - 1) * 2);
      else
        maxAudioMs = Math.max(
          maxAudioMs,
          Math.abs(start - video[n - 1]) * 1000,
        );
    }
  }
  assert.ok(maxAudioMs <= 100, `AAC drift ${maxAudioMs} ms`);
  console.log(
    "3 AAC tracks, 12 boundaries, max offset ms",
    maxAudioMs.toFixed(2),
  );
}

const downloads = [];
export async function pace(file, size) {
  if (!/^seg-[01]-/.test(file)) return;
  const rate = downloads.length < 2 ? 800000 : 20000000;
  downloads.push({ file, rate });
  await delay(Math.ceil((size * 8000) / rate));
}

export async function checkPlayback(page) {
  const video = page.locator("video");
  await video.evaluate(async (v) => {
    window.framesLog = [];
    window.cuesLog = [];
    const pl = v.textTracks[0];
    if (pl.language !== "pl") throw Error("Missing Polish captions");
    pl.mode = "showing";
    pl.oncuechange = () =>
      window.cuesLog.push([v.currentTime, pl.activeCues.length]);
    function frame(_, m) {
      if (m.mediaTime >= 2) window.captionBoundary ??= m.mediaTime;
      if (window.framesLog.at(-1)?.[0] !== m.height)
        window.framesLog.push([m.height, m.mediaTime]);
      v.requestVideoFrameCallback(frame);
    }
    v.requestVideoFrameCallback(frame);
    v.muted = true;
    await v.play();
  });
  await page.waitForFunction(
    () =>
      window.framesLog.some(([h]) => h === 540) && window.cuesLog.length >= 2,
    null,
    { timeout: 21000 },
  );
  const { frames, cues, audio, boundary } = await video.evaluate((v) => ({
    frames: window.framesLog,
    cues: window.cuesLog,
    audio: v.webkitAudioDecodedByteCount,
    boundary: window.captionBoundary,
  }));
  assert.ok(audio > 0);
  assert.deepEqual(
    frames.map(([h]) => h),
    [360, 540],
  );
  assert.ok(frames[0][1] < 0.1);
  assert.deepEqual(
    cues.map(([, active]) => active),
    [1, 0],
  );
  assert.ok(Math.abs(cues[0][0] - frames[0][1]) <= 0.25);
  assert.ok(Math.abs(boundary - 2) < 0.1);
  assert.ok(Math.abs(cues[1][0] - boundary) <= 0.25);
  assert.ok(
    downloads
      .slice(0, 2)
      .every((d) => d.rate === 800000 && d.file.startsWith("seg-0-")),
  );
  assert.ok(
    downloads.some((d) => d.rate === 20000000 && d.file.startsWith("seg-1-")),
  );
  console.log(
    page.context().browser().version(),
    "video 0.8→20 Mbps, [height, seconds]",
    frames,
    "Polish cues [seconds, active]",
    cues,
  );
}
