import { useEffect, useRef, useState } from "react";
import { MonitorPlay, Play } from "lucide-react";
import type { Signed } from "../../../packages/contracts/break.js";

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

async function post(path: string, body: unknown, timeout = 2000) {
  const response = await fetch(`/api/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw Error();
  return response.json();
}

async function settle(slot: Slot, action: Action) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await post(`decisions/${action}`, slot.signed);
      if (result.state === "spent")
        return result.duplicate ? "Duplikat · bez dopłaty" : "Zaksięgowano";
      return result.state === "released" || result.state === "expired"
        ? "Bez opłaty"
        : "Do uzgodnienia";
    } catch {
      /* Retry with the identical signed occurrence. */
    }
  }
  return "Brak potwierdzenia";
}

export function HlsPlayer() {
  const video = useRef<HTMLVideoElement>(null);
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  const [state, status] = useState("Gotowy");
  const [busy, lock] = useState(false);
  const [receipts, record] = useState<Record<string, string>>({});
  async function start() {
    const v = video.current;
    if (!v || busy) return;
    cleanup.current();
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
    record({});
    status("Przygotowanie HLS…");
    const fallback = (offset = 0) => {
      if (!active) return;
      cleanup.current();
      lock(false);
      v.src = "/media/film.webm";
      v.currentTime = offset;
      status("Film · Orbita · bez HLS");
      void v.play().catch(() => status("Uruchom film w odtwarzaczu"));
    };
    try {
      const { default: Hls } = await import("hls.js");
      if (!active) return;
      if (!Hls.isSupported() || !v.requestVideoFrameCallback) return fallback();
      const session: Session = await post("stream/hls", {}, 12000);
      const tracker = frameTracker(session.breaks, (slot, action) => {
        void settle(slot, action).then((message) => {
          if (active)
            record((previous) => ({ ...previous, [slot.position]: message }));
        });
      });
      finish = tracker.finish;
      if (!active) return finish();
      const text = localPlaylist(session.playlist, location.origin);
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
          status(slot ? `Reklama · ${slot.position}` : "Film · Orbita");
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
          controls={state !== "Gotowy"}
          muted
          playsInline
          poster="/orbita.svg"
          aria-label="Orbita"
        />
        {state === "Gotowy" && (
          <button
            type="button"
            className="center"
            aria-label="Rozpocznij seans"
            onClick={start}
          >
            <Play fill="currentColor" />
          </button>
        )}
      </div>
      <div className="bar">
        <button
          className="primary"
          type="button"
          onClick={start}
          disabled={busy}
        >
          <Play fill="currentColor" />
          Odtwórz
        </button>
        <span aria-live="polite">{state}</span>
      </div>
      <div className="info" aria-live="polite">
        {Object.entries(receipts).map(([position, message]) => (
          <div key={position}>
            {position} · {message}
          </div>
        ))}
      </div>
    </section>
  );
}
