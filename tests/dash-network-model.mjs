import assert from "node:assert/strict";
export function playback(events) {
  assert.equal(events[0][0], "click");
  assert.equal(events.at(-1)[0], "ended");
  let frame,
    wait,
    pause,
    waitingMs = 0,
    pauseMs = 0,
    previous = 0;
  for (const [event, time] of events) {
    assert.ok(Number.isFinite(time) && time >= previous);
    previous = time;
    assert.ok(!["error", "seeking", "ratechange"].includes(event));
    if (event === "frame") frame ??= time;
    if (frame === undefined) continue;
    if (event === "waiting" && pause === undefined) wait ??= time;
    if (event === "pause") pause ??= time;
    if (["playing", "pause", "ended"].includes(event) && wait !== undefined) {
      waitingMs += time - wait;
      wait = undefined;
    }
    if (["playing", "ended"].includes(event) && pause !== undefined) {
      pauseMs += time - pause;
      pause = undefined;
    }
  }
  const activeMs = previous - frame - pauseMs;
  assert.ok(activeMs > 0);
  return {
    startupMs: frame - events[0][1],
    activeMs,
    waitingMs,
    pauseMs,
    ratio: waitingMs / activeMs,
  };
}
