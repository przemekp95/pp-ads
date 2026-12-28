import assert from "node:assert/strict";

// Synthetic Orbita and PP spot have distinct constant top-left backgrounds.
// Observe presented pixels independently of the player's FRAG_CHANGED events.
export function observe(video) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const frames = [];
  function sample(at, { mediaTime: t }) {
    if (!video.paused && !video.seeking) {
      ctx.drawImage(video, 0, 0, 8, 8, 0, 0, 1, 1);
      frames.push({ at, t, blue: ctx.getImageData(0, 0, 1, 1).data[2] });
    }
    if (frames.length < 2400) video.requestVideoFrameCallback(sample);
  }
  video.requestVideoFrameCallback(sample);
  return frames;
}
export function checkBreak(frames) {
  const runs = [];
  let previous,
    maxGapMs = 0;
  for (const f of frames) {
    assert.ok(Number.isFinite(f.at) && Number.isFinite(f.t));
    if (previous) {
      const gap = f.at - previous.at;
      assert.ok(gap >= 0 && gap <= 2000, "presentation gap over one segment");
      assert.ok(
        f.t >= previous.t && f.t - previous.t <= 2,
        "media clock discontinuity",
      );
      maxGapMs = Math.max(gap, maxGapMs);
    }
    const kind =
      Math.abs(f.blue - 39) < 15
        ? "film"
        : Math.abs(f.blue - 88) < 15
          ? "spot"
          : "unknown";
    if (runs.at(-1)?.kind !== kind) runs.push({ kind, start: f.t });
    previous = f;
  }
  assert.deepEqual(
    runs.map((r) => r.kind),
    ["film", "spot", "film"],
  );
  const spotSeconds = runs[2].start - runs[1].start;
  assert.ok(Math.abs(spotSeconds - 10) <= 0.5, `spot length ${spotSeconds}`);
  assert.ok(previous.t - runs[2].start >= 0.25, "film did not advance");
  return { frames: frames.length, spotSeconds, maxGapMs };
}
export function checkFilm(frames) {
  assert.ok(frames.length > 10 && frames.at(-1).t - frames[0].t > 2);
  assert.ok(
    frames.every((f) => Math.abs(f.blue - 39) < 15),
    "unexpected movie pixels",
  );
  return { count: frames.length, first: frames[0].t, last: frames.at(-1).t };
}
