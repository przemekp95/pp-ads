import { useEffect, useRef, useState } from "react";
import { MonitorPlay } from "lucide-react";
import type { Signed } from "../../../packages/contracts/break.js";

import { PlaybackBar, PosterStart, post, settle, emit } from "./Playback.js";
type Slot = {
  position: "pre" | "mid" | "post";
  start: number;
  end: number;
  signed: Signed;
};
type Session = { playlist: string; breaks: Slot[] };
type Action = "confirm" | "release";

export function frameTracker<T extends { start: number; end: number }>(
  slots: T[],
  settle: (slot: T, action: Action) => void,
) {
  const pending = new Set(slots);
  return {
    frame(time: number) {
      const slot = slots.find((s) => s.start <= time && time < s.end);
      if (slot && pending.delete(slot)) settle(slot, "confirm");
      return slot;
    },
    finish() {
      for (const slot of pending) settle(slot, "release");
      pending.clear();
    },
  };
}

export function localPlaylist(text: string, origin: string) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (/^\/hls\/[a-f0-9]{64}\.ts$/.test(line)) return origin + line;
      if (line === "" || (line.startsWith("#") && !/URI\s*=/i.test(line)))
        return line;
      throw Error("Invalid segment");
    })
    .join("\n");
}

export function HlsPlayer({ lab = false }: { lab?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  const [state, status] = useState("Gotowy");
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
      const tracker = frameTracker(session.breaks, (slot, action) => {
        const kind = `${slot.position}-roll` as const;
        if (lab && active && action === "confirm")
          emit(kind, "Pierwsza klatka");
        void settle(
          slot.signed,
          action === "confirm",
          loss,
          kind,
          () => lab && active,
        );
      });
      finish = tracker.finish;
      if (!active) return finish();
      const text = localPlaylist(session.playlist, location.origin);
      if (lab) {
        const playlist = session.playlist
          .split(/\r?\n/)
          .filter((line) =>
            /^(?:#EXTM3U|#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|DISCONTINUITY|ENDLIST)|#EXTINF:[\d.]+,)$/.test(
              line,
            ),
          )
          .join("\n");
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
          const slot = tracker.frame(meta.mediaTime);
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
        finish();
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
        Podgląd emisji <span>SSAI · HLS</span>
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
        {!busy && <PosterStart start={start} label="Odtwórz" />}
      </div>
      <PlaybackBar
        state={state}
        busy={busy}
        loss={loss}
        simulate={lab ? simulate : undefined}
      />
    </section>
  );
}
