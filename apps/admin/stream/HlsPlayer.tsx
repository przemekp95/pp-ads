import { frameEvents } from "./FrameEvents.js";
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

const rendition = /^\/cmaf\/[a-f0-9]{64}\.m3u8$/;
const subtitles =
  /^#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Polski",LANGUAGE="pl",AUTOSELECT=YES,DEFAULT=NO,URI="(\/cmaf\/[a-f0-9]{64}\.m3u8)"$/;
const segmentPath = /^\/hls\/[a-f0-9]{64}\.ts$/;
// Only display the tags emitted by our VOD packager. Never forward arbitrary metadata.
const previewTag =
  /^(?:#EXTM3U|#EXT-X-(?:VERSION:\d{1,2}|TARGETDURATION:\d{1,4}|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|DISCONTINUITY|ENDLIST)|#EXTINF:\d{1,4}(?:\.\d{1,6})?,)$/;
export function previewPlaylist(text: string) {
  let index = 0;
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      if (rendition.test(line)) return [`[variant-${++index}.m3u8]`];
      if (segmentPath.test(line)) return [`[segment-${++index}.ts]`];
      return !line || previewTag.test(line) ? [line] : [];
    })
    .join("\n");
}

export function localPlaylist(text: string, origin: string) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (segmentPath.test(line) || rendition.test(line)) return origin + line;
      const sub = subtitles.exec(line);
      if (sub) return line.replace(sub[1], origin + sub[1]);
      if (line === "" || (line.startsWith("#") && !/URI\s*=/i.test(line)))
        return line;
      throw Error("Invalid segment");
    })
    .join("\n");
}

export function programTime(
  time: number,
  slots: { start: number; end: number }[],
) {
  return Math.min(
    12,
    Math.max(
      0,
      time -
        slots.reduce(
          (sum, { start, end }) =>
            sum + Math.max(0, Math.min(time, end) - start),
          0,
        ),
    ),
  );
}

export function HlsPlayer({ lab = false, lang = "pl" }: PlayerProps) {
  const click = useRef<ReturnType<typeof frameEvents>["click"] | undefined>(
    undefined,
  );
  const video = useRef<HTMLVideoElement>(null);
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  const [state, status] = useState<PlayerState>("Gotowy");
  const [visible, show] = useState(false);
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
      click.current = undefined;
      v.onended = null;
      v.onerror = null;
      stop();
      finish();
    };
    lock(true);
    v.focus({ preventScroll: true });
    status(lab ? "Przygotowanie HLS…" : "Ładowanie…");
    let slots: Slot[] = [];
    let lastFrame = 0;
    const fallback = (offset = 0) => {
      if (!active) return;
      cleanup.current();
      const ended = () => {
        v.pause();
        v.ontimeupdate = v.onseeking = null;
        status("Koniec");
        lock(false);
      };
      v.onended = ended;
      if (offset >= 12) {
        ended();
        return;
      }
      v.onerror = () => {
        status("Błąd filmu");
        lock(false);
      };
      let live = true;
      let destroy = () => {};
      const play = () => {
        if (!live) return;
        v.currentTime = offset;
        status("Film · Orbita");
        void v.play().catch(() => {
          if (live) status("Uruchom film w odtwarzaczu");
        });
      };
      cleanup.current = () => {
        live = false;
        v.ontimeupdate = v.onseeking = v.onended = v.onerror = null;
        destroy();
      };
      const direct = () => {
        if (!live) return;
        destroy();
        destroy = () => {};
        v.ontimeupdate = v.onseeking = () => {
          if (v.currentTime >= 12) ended();
        };
        v.src = "/media/film.webm";
        play();
      };
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (!live) return;
          if (!Hls.isSupported()) return direct();
          const clean = new Hls({ manifestLoadingMaxRetry: 0 });
          destroy = () => clean.destroy();
          clean.on(Hls.Events.ERROR, (_, error) => {
            if (error.fatal) direct();
          });
          clean.on(Hls.Events.MANIFEST_PARSED, play);
          clean.loadSource("/api/v1/stream/film.m3u8");
          clean.attachMedia(v);
        })
        .catch(direct);
    };
    try {
      const { default: Hls } = await import("hls.js");
      if (!active) return;
      if (!Hls.isSupported() || !v.requestVideoFrameCallback) return fallback();
      const response = await post("stream/hls", {}, AbortSignal.timeout(20000));
      const session: Session = await response.json();
      const checked = await post(
        "stream/verify",
        session,
        AbortSignal.timeout(2000),
      );
      if ((await checked.json()).valid !== true)
        throw Error("Invalid timeline");
      slots = session.breaks;
      const events = new Map<Slot, ReturnType<typeof frameEvents>>();
      let current: VideoFrameCallbackMetadata;
      const completions = new Map<Slot, () => Promise<void>>();
      const tracker = frameTracker(session.breaks, (slot, action) => {
        const kind = `${slot.position}-roll` as const;
        if (lab && active && action === "confirm")
          emit(kind, "Pierwsza klatka");
        const report = () => lab && active;
        if (action === "confirm" && slot.signed.context.evidence === "ssai") {
          const observer = frameEvents(
            slot.signed,
            "ssai",
            slot.start,
            slot.end,
            loss,
            kind,
            report,
          );
          observer.frame(current, v.played);
          events.set(slot, observer);
          completions.set(slot, async () => {
            await observer.finish();
          });
        } else if (action === "confirm")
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
        fallback(programTime(time, slots));
        return true;
      };
      v.onpause =
        v.onwaiting =
        v.onseeking =
          () => {
            click.current = undefined;
            show(false);
          };
      v.onplay = expired;
      let callback: number;
      const frame: VideoFrameRequestCallback = (_, meta) => {
        if (!active) return;
        if (!v.paused && !v.seeking) {
          if (expired()) return;
          lastFrame = meta.mediaTime;
          current = meta;
          const slot = tracker.frame(meta.mediaTime, v.played);
          const observer = slot && events.get(slot);
          observer?.frame(meta, v.played);
          click.current = observer?.click;
          show(Boolean(observer));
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
        v.onpause = v.onwaiting = v.onseeking = v.onplay = null;
        show(false);
        v.cancelVideoFrameCallback(callback);
        hls.destroy();
        URL.revokeObjectURL(url);
      };
      v.onended = () => {
        tracker.finish(v.played);
        status("Koniec");
        lock(false);
      };
      const mediaFailure = () => {
        if (!active) return;
        const time = v.currentTime || lastFrame;
        const failing = slots.find(
          (slot) => slot.start <= time && time < slot.end,
        );
        if (failing?.signed.context.evidence === "ssai") {
          const observer =
            events.get(failing) ??
            frameEvents(
              failing.signed,
              "ssai",
              failing.start,
              failing.end,
              loss,
              `${failing.position}-roll`,
              () => false,
            );
          void observer.error();
        }
        fallback(programTime(time, slots));
      };
      v.onerror = mediaFailure;
      hls.on(Hls.Events.ERROR, (_, error) => {
        if (error.fatal) mediaFailure();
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
      {state.startsWith("Reklama") && visible && (
        <a
          href="/#stream"
          target="_blank"
          rel="noreferrer"
          onClickCapture={(e) => {
            if (!click.current?.(video.current, e.nativeEvent))
              e.preventDefault();
          }}
        >
          {lang === "en" ? "Open ad" : "Otwórz reklamę"}
        </a>
      )}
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
