import type { Signed } from "../../../packages/contracts/break.js";
type Mode = "csai" | "ssai";
type Milestone =
  | "first-frame"
  | "start"
  | "q1"
  | "q2"
  | "q3"
  | "complete"
  | "error"
  | "click"
  | "segment"
  | "manifest"
  | "prefetch";
export function playbackEvent(
  signed: Signed,
  mode: Mode,
  meta: VideoFrameCallbackMetadata,
  type: Milestone,
  startSeconds = 0,
) {
  if (
    type === "first-frame" &&
    (signed.context.evidence !== mode ||
      startSeconds !== (mode === "ssai" ? signed.context.ssaiOffset : 0) ||
      !Number.isFinite(meta.mediaTime) ||
      meta.mediaTime < startSeconds ||
      meta.mediaTime >= startSeconds + signed.context.maxSeconds)
  )
    throw Error("Frame outside signed break");
  return {
    ...signed,
    event: {
      id: crypto.randomUUID(),
      source: "player",
      mode,
      type,
      atMs: Date.now(),
      mediaMs: Math.max(0, Math.round((meta.mediaTime - startSeconds) * 1000)),
      frames: meta.presentedFrames,
      automated:
        typeof navigator !== "undefined" && navigator.webdriver === true,
    },
  };
}
export function playbackReceipt(
  signed: Signed,
  mode: Mode,
  meta: VideoFrameCallbackMetadata,
  startSeconds = 0,
) {
  return playbackEvent(signed, mode, meta, "first-frame", startSeconds);
}
