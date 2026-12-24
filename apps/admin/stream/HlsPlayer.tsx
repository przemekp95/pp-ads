import { useEffect, useRef, useState } from "react";
import { MonitorPlay } from "lucide-react";
import type { Signed } from "../../../packages/contracts/break.js";

import {
  type PlayerState,
  type PlayerProps,
  PlaybackBar,
  PosterStart,
  post,
  settle,
  confirmSpot,
  playedThrough,
  emit,
} from "./Playback.js";
type Slot = {
  position: "pre" | "mid" | "post";
  start: number;
  end: number;
  signed: Signed;
};
type Session = { playlist: string; breaks: Slot[] };
type Action = "complete" | "confirm" | "release";

export function frameTracker<T extends { start: number; end: number }>(
  slots: T[],
  settle: (slot: T, action: Action) => void,
) {
  const pending = new Set(slots);
  const started = new Set<T>();
  function check(played?: TimeRanges) {
    if (!played) return;
    for (const slot of started) {
      if (playedThrough(played, slot.start, slot.end)) {
        started.delete(slot);
        settle(slot, "complete");
      }
    }
  }
  return {
    frame(time: number, played?: TimeRanges) {
      check(played);
      const slot = slots.find((s) => s.start <= time && time < s.end);
      if (slot && pending.delete(slot)) {
        started.add(slot);
        settle(slot, "confirm");
      }
      return slot;
    },
    finish(played?: TimeRanges) {
      check(played);
      started.clear();
      for (const slot of pending) settle(slot, "release");
      pending.clear();
    },
  };
}

const segmentPath = /^\/hls\/[a-f0-9]{64}\.ts$/;
// Only display the tags emitted by our VOD packager. Never forward arbitrary metadata.
const previewTag =
  /^(?:#EXTM3U|#EXT-X-(?:VERSION:\d{1,2}|TARGETDURATION:\d{1,4}|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|DISCONTINUITY|ENDLIST)|#EXTINF:\d{1,4}(?:\.\d{1,6})?,)$/;
export function previewPlaylist(text: string) {
  let index = 0;
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      if (segmentPath.test(line)) return [`[segment-${++index}.ts]`];
      return !line || previewTag.test(line) ? [line] : [];
    })
    .join("\n");
}

export function localPlaylist(text: string, origin: string) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (segmentPath.test(line)) return origin + line;
      if (line === "" || (line.startsWith("#") && !/URI\s*=/i.test(line)))
        return line;
      throw Error("Invalid segment");
    })
    .join("\n");
}

export function HlsPlayer({ lab = false, lang = "pl" }: PlayerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  const [state, status] = useState<PlayerState>("Gotowy");
  const [busy, lock] = useState(false);
  const [loss, simulate] = useState(false);
  async function start() {
    const v = video.current;
    if (!v || busy) return;
    cleanup.current();
    if (lab) window.dispatchEvent(new Event("pp:session-start"));
    let active = true;
    let stop = () => {};
    let finish = () => {};
    cleanup.current = () => {
      active = false;
      v.onended = null;
      v.onerror = null;
      stop();
      finish();
    };
    lock(true);
    v.focus({ preventScroll: true });
    status(lab ? "Przygotowanie HLS…" : "Ładowanie…");
    const fallback = (offset = 0) => {
      if (!active) return;
      cleanup.current();
      v.onended = () => {
        status("Koniec");
        lock(false);
      };
      v.onerror = () => {
        status("Błąd filmu");
        lock(false);
      };
      v.src = "/media/film.webm";
      v.currentTime = offset;
      status(lab ? "Film · Orbita · bez HLS" : "Film · Orbita");
      void v.play().catch(() => status("Uruchom film w odtwarzaczu"));
    };
    try {
      const { default: Hls } = await import("hls.js");
      if (!active) return;
      if (!Hls.isSupported() || !v.requestVideoFrameCallback) return fallback();
      const response = await post("stream/hls", {}, AbortSignal.timeout(12000));
      const session: Session = await response.json();
      const completions = new Map<Slot, () => Promise<void>>();
      const tracker = frameTracker(session.breaks, (slot, action) => {
        const kind = `${slot.position}-roll` as const;
        if (lab && active && action === "confirm")
          emit(kind, "Pierwsza klatka");
        const report = () => lab && active;
        if (action === "confirm")
          completions.set(slot, confirmSpot(slot.signed, loss, kind, report));
        else if (action === "complete") void completions.get(slot)?.();
        else void settle(slot.signed, false, false, kind, report);
      });
      finish = tracker.finish;
      if (!active) return finish();
      const text = localPlaylist(session.playlist, location.origin);
      if (lab) {
        const playlist = previewPlaylist(session.playlist);
        emit("HLS", "Playlista HLS", response, playlist);
      }
      const url = URL.createObjectURL(
        new Blob([text], { type: "application/vnd.apple.mpegurl" }),
      );
      const hls = new Hls();
      // Immutable VOD playlist. Once any decision expires, continue on the
      // original film timeline, excluding the ad seconds already played.
      const expires = Math.min(
        ...session.breaks.map((slot) => slot.signed.context.expires),
      );
      const expired = () => {
        if (Date.now() < expires) return false;
        const time = v.currentTime;
        const ads = session.breaks.reduce(
          (sum, { start, end }) =>
            sum + Math.max(0, Math.min(time, end) - start),
          0,
        );
        fallback(Math.max(0, time - ads));
        return true;
      };
      v.onplay = expired;
      let callback: number;
      const frame: VideoFrameRequestCallback = (_, meta) => {
        if (!active) return;
        if (!v.paused && !v.seeking) {
          if (expired()) return;
          const slot = tracker.frame(meta.mediaTime, v.played);
          status(
            slot
              ? lab
                ? `Reklama · ${slot.position}`
                : "Reklama"
              : "Film · Orbita",
          );
        }
        callback = v.requestVideoFrameCallback(frame);
      };
      stop = () => {
        v.onplay = null;
        v.cancelVideoFrameCallback(callback);
        hls.destroy();
        URL.revokeObjectURL(url);
      };
      v.onended = () => {
        tracker.finish(v.played);
        status("Koniec");
        lock(false);
      };
      v.onerror = () => fallback();
      hls.on(Hls.Events.ERROR, (_, error) => {
        if (error.fatal) fallback();
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!active) return;
        void v.play().catch(() => {
          if (active) status("Uruchom film w odtwarzaczu");
        });
      });
      callback = v.requestVideoFrameCallback(frame);
      hls.loadSource(url);
      hls.attachMedia(v);
    } catch {
      fallback();
    }
  }
  return (
    <section className="player">
      <h2>
        <MonitorPlay />
        {lang === "en" ? "Playback preview" : "Podgląd emisji"}{" "}
        <span>SSAI · HLS</span>
      </h2>
      <div className="screen">
        <video
          ref={video}
          tabIndex={busy ? 0 : -1}
          controls={busy}
          muted
          playsInline
          poster="/orbita.svg"
          aria-label="Orbita"
        />
        {!busy && (
          <PosterStart
            start={start}
            label={lang === "en" ? "Play" : "Odtwórz"}
          />
        )}
      </div>
      <PlaybackBar
        lang={lang}
        state={state}
        busy={busy}
        loss={loss}
        simulate={lab ? simulate : undefined}
      />
    </section>
  );
}
