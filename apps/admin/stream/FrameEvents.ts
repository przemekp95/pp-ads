import type { Signed } from "../../../packages/contracts/break.js";
import {
  post,
  confirmSpot,
  playedThrough,
  type Placement,
} from "./Playback.js";
import { playbackEvent, playbackReceipt } from "./receipt.js";

export function frameEvents(
  signed: Signed,
  mode: "csai" | "ssai",
  start: number,
  end: number,
  drop: boolean,
  placement: Placement,
  report: () => boolean,
) {
  let latest: VideoFrameCallbackMetadata | undefined;
  let complete: (() => Promise<void>) | undefined;
  let next = 0;
  let pending = Promise.resolve();
  const marks = ["start", "q1", "q2", "q3"] as const;
  function send(type: (typeof marks)[number] | "click" | "error") {
    if (!latest && type !== "error") return;
    const payload = playbackEvent(
      signed,
      mode,
      latest ??
        ({
          mediaTime: start,
          presentedFrames: 0,
        } as VideoFrameCallbackMetadata),
      type,
      start,
    );
    pending = pending
      .then(async () => {
        const deliver = () =>
          post("decisions/events", payload, AbortSignal.timeout(2000));
        // Quartiles depend on start. Preserve its ID even if only the ACK was lost.
        if (type === "start") await deliver().catch(deliver);
        else await deliver();
      })
      .catch(() => {});
    return pending;
  }
  return {
    frame(meta: VideoFrameCallbackMetadata, played: TimeRanges) {
      if (meta.mediaTime < start || meta.mediaTime >= end) return;
      latest = meta;
      if (!complete)
        complete = confirmSpot(
          playbackReceipt(signed, mode, meta, start),
          drop,
          placement,
          report,
          () => playbackEvent(signed, mode, latest ?? meta, "complete", start),
          (ack) => {
            pending = ack;
            return () => pending;
          },
        );
      while (
        next < marks.length &&
        meta.mediaTime >= start + ((end - start) * next) / 4
      ) {
        const threshold = start + ((end - start) * next) / 4;
        if (next && !playedThrough(played, start, threshold)) break;
        send(marks[next++]);
      }
    },
    click(video: HTMLVideoElement | null, event: MouseEvent) {
      if (
        !event.isTrusted ||
        !latest ||
        !video ||
        video.paused ||
        video.ended ||
        video.seeking ||
        video.readyState < 2 ||
        video.currentTime < start ||
        video.currentTime >= end ||
        Date.now() >= signed.context.expires
      )
        return false;
      void send("click");
      return true;
    },
    error: () => send("error"),
    finish: () => complete?.(),
  };
}
