import { frameEvents } from "./FrameEvents.js";
import { creative, schedule, attach } from "./Csai.js";
import { useEffect, useRef, useState } from "react";
import { type Signed, isFill } from "../../../packages/contracts/break.js";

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
  type Placement,
} from "./Playback.js";
function playSpot(
  video: HTMLVideoElement,
  blob: Blob,
  signal: AbortSignal,
  onFrame: () => () => Promise<void>,
  observer?: ReturnType<typeof frameEvents>,
) {
  if (!video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) {
    void observer?.error();
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const url = URL.createObjectURL(blob);
    const source = new AbortController();
    let timer: number;
    let done = false;
    let complete: (() => Promise<void>) | undefined;
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      video.onended =
        video.onerror =
        video.ontimeupdate =
        video.onplay =
        video.onpause =
          null;
      if (frame !== undefined) video.cancelVideoFrameCallback(frame);
      source.abort();
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve();
    }
    function failure() {
      if (!done) void observer?.error();
      finish();
    }
    function arm() {
      clearTimeout(timer);
      timer = window.setTimeout(failure, 3500);
    }
    let frame: number;
    function observe(_: number, meta: VideoFrameCallbackMetadata) {
      if (done || signal.aborted) return;
      if (
        !video.paused &&
        !video.seeking &&
        (observer || video.currentSrc === url)
      ) {
        observer?.frame(meta, video.played);
        complete ??= onFrame();
      }
      if (observer) frame = video.requestVideoFrameCallback(observe);
    }
    function play() {
      if (done) return;
      frame = video.requestVideoFrameCallback(observe);
      void video.play().catch(failure);
    }
    signal.addEventListener("abort", finish, { once: true });
    video.onerror = failure;
    video.onended = () => {
      if (
        !signal.aborted &&
        (observer || video.currentSrc === url) &&
        playedThrough(video.played, 0, video.duration)
      )
        void complete?.();
      finish();
    };
    video.onpause = () => clearTimeout(timer);
    video.onplay = arm;
    video.ontimeupdate = () => {
      if (!video.paused) arm();
    };
    arm();
    if (observer)
      void attach(video, url, source.signal, failure).then(play, failure);
    else {
      video.src = url;
      play();
    }
  });
}

export function Rolls({
  lab = false,
  lang = "pl",
  hls = false,
}: PlayerProps & { hls?: boolean }) {
  const click = useRef<(() => void) | undefined>(undefined);
  const movie = useRef<HTMLVideoElement>(null),
    ad = useRef<HTMLVideoElement>(null);
  const [busy, lock] = useState(false),
    [loss, simulate] = useState(false);
  const [state, status] = useState<PlayerState>("Gotowy");

  const session = useRef<AbortController | null>(null);
  useEffect(() => () => session.current?.abort(), []);
  function start() {
    const film = movie.current,
      spot = ad.current;
    if (!film || !spot || busy) return;
    const controller = new AbortController();
    if (lab) window.dispatchEvent(new Event("pp:session-start"));
    session.current = controller;
    const playback = crypto.randomUUID();
    const signal = controller.signal;
    lock(true);
    status("Ładowanie…");
    const report = () => lab && !signal.aborted;
    let mid = false,
      midSeconds = 45,
      enabled = true;
    function end(message: PlayerState) {
      controller.abort();
      lock(false);
      status(message);
    }
    const run = async (placement: Placement) => {
      film.pause();
      status(lab ? `Decyzja · ${placement}` : "Ładowanie…");
      function note(value: string) {
        if (report()) emit(placement, value);
      }
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
      let reservation: Signed | undefined;
      try {
        if (!enabled) throw Error();
        const signed: Signed = await (
          await post(
            "stream/break",
            {
              vp9: Boolean(spot.canPlayType('video/webm; codecs="vp9"')),
              placement,
              session: playback,
              ...(hls ? { evidence: "csai" } : {}),
            },
            timeout,
          )
        ).json();
        const response = await post("decisions", signed, timeout);
        const decision: unknown = await response.json();
        if (isFill(decision)) {
          reservation = signed;
          if (report()) emit(placement, "Rezerwacja", response);
          const observer = hls
            ? frameEvents(signed, "csai", 0, 10, loss, placement, report)
            : undefined;
          const blob = hls
            ? await creative(signed, decision, timeout)
            : await (await post("decisions/media", signed, timeout)).blob();
          if (signal.aborted) return;
          click.current = observer?.click;
          status(lab ? `Reklama · ${placement}` : "Reklama");
          await playSpot(
            spot,
            blob,
            signal,
            () => {
              reservation = undefined;
              note("Pierwsza klatka");
              return observer
                ? async () => {
                    await observer.finish();
                  }
                : confirmSpot(signed, loss, placement, report);
            },
            observer,
          );
          click.current = undefined;
        } else note("Brak reklamy");
      } catch {
        note("Reklama niedostępna");
      } finally {
        if (reservation)
          void settle(reservation, false, false, placement, report);
      }
      if (signal.aborted) return;
      if (placement === "post-roll") {
        status("Koniec filmu");
        lock(false);
        return;
      }
      status("Film · Orbita");
      try {
        await film.play();
      } catch {
        if (!signal.aborted) end("Błąd filmu");
      }
    };
    film.onseeking = () => {
      if (film.currentTime >= midSeconds) mid = true;
    };
    film.ontimeupdate = () => {
      if (
        !mid &&
        !film.paused &&
        !film.seeking &&
        film.currentTime >= midSeconds
      ) {
        mid = true;
        void run("mid-roll");
      }
    };
    film.onended = () => void run("post-roll");
    film.onerror = () => end("Błąd filmu");
    signal.addEventListener("abort", () => {
      film.ontimeupdate = film.onseeking = film.onended = film.onerror = null;
    });
    if (!hls) {
      film.src = "/media/film.webm";
      void run("pre-roll");
      return;
    }
    void (async () => {
      try {
        midSeconds = await schedule(
          AbortSignal.any([signal, AbortSignal.timeout(3000)]),
        );
      } catch {
        enabled = false;
      }
      if (signal.aborted) return;
      try {
        await attach(film, "/api/v1/stream/film.m3u8", signal, () =>
          end("Błąd filmu"),
        );
      } catch {
        if (!signal.aborted) end("Błąd filmu");
        return;
      }
      if (!signal.aborted) await run("pre-roll");
    })();
  }
  const showing = state.startsWith("Reklama");
  const ready = !busy;
  useEffect(() => {
    if (state === "Gotowy") return;
    const target = showing ? ad.current : movie.current;
    if (
      document.activeElement === document.body ||
      document.activeElement === ad.current ||
      document.activeElement === movie.current
    ) {
      if (ready)
        movie.current?.parentElement
          ?.querySelector("button")
          ?.focus({ preventScroll: true });
      else target?.focus({ preventScroll: true });
    }
  }, [state, showing, ready]);
  return (
    <section className="player">
      <h2>
        Orbita{" "}
        <span>CSAI · {lang === "en" ? "three ad breaks" : "trzy przerwy"}</span>
      </h2>
      <div className="screen">
        <video
          ref={movie}
          tabIndex={busy ? 0 : -1}
          aria-label="Orbita"
          playsInline
          muted
          controls={state === "Film · Orbita"}
          poster="/orbita.svg"
          style={{ display: showing ? "none" : "block" }}
        />
        <video
          ref={ad}
          controls={showing}
          tabIndex={showing ? 0 : -1}
          aria-label={lang === "en" ? "Ad" : "Reklama"}
          playsInline
          muted
          style={{ display: showing ? "block" : "none" }}
        />
        {ready && (
          <PosterStart
            label={lang === "en" ? "Start watching" : undefined}
            start={() => {
              session.current?.abort();
              start();
            }}
          />
        )}
      </div>
      {showing && hls && (
        <a
          href="/#stream"
          target="_blank"
          rel="noreferrer"
          onClickCapture={() => click.current?.()}
        >
          Otwórz reklamę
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
