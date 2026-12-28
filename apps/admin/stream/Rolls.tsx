import { locale } from "./language.js";
import { frameEvents } from "./FrameEvents.js";
import { progress } from "./CsaiResume.js";
import { creative, schedule, attach, attachDash } from "./Csai.js";
import { useEffect, useRef, useState } from "react";
import { type Signed, isFill } from "../../../packages/contracts/break.js";

import {
  useDemoCaptions,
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
  active: (visible: boolean) => void,
  expires: number,
  observer?: ReturnType<typeof frameEvents>,
) {
  if (!video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) {
    void observer?.error();
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const hls = blob.type === "application/vnd.apple.mpegurl";
    const url = URL.createObjectURL(blob);
    const source = new AbortController();
    let timer: number;
    let done = false;
    let complete: (() => Promise<void>) | undefined;
    function finish() {
      if (done) return;
      done = true;
      active(false);
      clearTimeout(expiry);
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      video.onseeking =
        video.onwaiting =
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
    const expiry = window.setTimeout(
      failure,
      Math.max(0, expires - Date.now()),
    );
    let frame: number;
    function observe(_: number, meta: VideoFrameCallbackMetadata) {
      if (done || signal.aborted) return;
      if (
        !video.paused &&
        !video.seeking &&
        (hls || video.currentSrc === url)
      ) {
        if (Date.now() >= expires) return failure();
        observer?.frame(meta, video.played);
        complete ??= onFrame();
        active(true);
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
        (hls || video.currentSrc === url) &&
        playedThrough(video.played, 0, video.duration)
      )
        void complete?.();
      finish();
    };
    video.onseeking = video.onwaiting = () => active(false);
    video.onpause = () => {
      active(false);
      clearTimeout(timer);
    };
    video.onplay = arm;
    video.ontimeupdate = () => {
      if (!video.paused) arm();
    };
    arm();
    if (hls)
      void attach(video, url, source.signal, failure).then(play, failure);
    else {
      video.src = url;
      play();
    }
  });
}

export function Rolls({
  lab = false,
  lang = locale() === "en-US" ? "en" : "pl",
  hls = false,
  dash = false,
}: PlayerProps & { hls?: boolean; dash?: boolean }) {
  const adaptive = hls || dash;
  const [visible, show] = useState(false);
  const click = useRef<ReturnType<typeof frameEvents>["click"] | undefined>(
    undefined,
  );
  const movie = useRef<HTMLVideoElement>(null),
    ad = useRef<HTMLVideoElement>(null);
  useDemoCaptions(ad, lang);
  useDemoCaptions(movie, lang);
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
    const resume = adaptive && !lab ? progress(dash) : undefined;
    const playback = resume?.session ?? crypto.randomUUID();
    const signal = controller.signal;
    lock(true);
    status("Ładowanie…");
    const report = () => lab && !signal.aborted;
    let mid = resume?.saved?.mid ?? false,
      midSeconds = 45,
      enabled = true;
    function end(message: PlayerState) {
      controller.abort();
      lock(false);
      status(message);
    }
    const run = async (placement: Placement) => {
      film.pause();
      if (placement === "post-roll") resume?.clear();
      else resume?.save(film.currentTime, mid);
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
              ...(adaptive ? { evidence: "csai" } : {}),
            },
            timeout,
          )
        ).json();
        const response = await post("decisions", signed, timeout);
        const decision: unknown = await response.json();
        if (isFill(decision)) {
          reservation = signed;
          if (report()) emit(placement, "Rezerwacja", response);
          const observer = adaptive
            ? frameEvents(signed, "csai", 0, 10, loss, placement, report)
            : undefined;
          const blob = adaptive
            ? await creative(signed, decision, timeout, dash)
            : await (await post("decisions/media", signed, timeout)).blob();
          if (signal.aborted) return;
          if (
            adaptive &&
            (!Number.isSafeInteger(signed.context.expires) ||
              signed.context.expires <= Date.now() ||
              signed.context.session !== playback ||
              signed.context.placement !== placement ||
              signed.context.maxSeconds !== 10)
          )
            throw Error();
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
            show,
            adaptive ? signed.context.expires : Date.now() + 60000,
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
      await playFilm();
    };
    const playFilm = async () => {
      status("Film · Orbita");
      try {
        await film.play();
      } catch {
        if (!signal.aborted) end("Błąd filmu");
      }
    };
    if (resume) {
      window.addEventListener(
        "pagehide",
        () => {
          if (!film.ended && film.readyState >= 2 && !film.seeking)
            resume.save(film.currentTime, mid);
        },
        { signal },
      );
    }
    film.onseeking = () => {
      if (film.currentTime >= midSeconds) mid = true;
    };
    film.ontimeupdate = () => {
      if (!film.paused && !film.seeking) resume?.save(film.currentTime, mid);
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
    if (!adaptive) {
      film.src = "/media/film.webm";
      void run("pre-roll");
      return;
    }
    void (async () => {
      try {
        midSeconds = await schedule(
          AbortSignal.any([signal, AbortSignal.timeout(3000)]),
          dash,
        );
      } catch {
        enabled = false;
      }
      if (signal.aborted) return;
      try {
        const fail = () => end("Błąd filmu");
        const position = resume?.saved?.position ?? 0;
        if (dash) await attachDash(film, signal, fail, position);
        else
          await attach(
            film,
            "/api/v1/stream/film.m3u8",
            signal,
            fail,
            position,
          );
      } catch {
        if (!signal.aborted) end("Błąd filmu");
        return;
      }
      if (!signal.aborted) {
        if (resume?.saved) await playFilm();
        else await run("pre-roll");
      }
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
          aria-label={dash ? "Orbita · MPEG-DASH" : "Orbita"}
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
            label={lang === "en" ? "Start watching" : "Rozpocznij seans"}
            start={() => {
              session.current?.abort();
              start();
            }}
          />
        )}
      </div>
      {showing && adaptive && visible && (
        <a
          href={lang === "en" ? "/?lang=en#stream" : "/#stream"}
          target="_blank"
          rel="noreferrer"
          onClickCapture={(e) => {
            if (!click.current?.(ad.current, e.nativeEvent)) e.preventDefault();
          }}
        >
          {lang === "en" ? "Open ad" : "Otwórz reklamę"}
        </a>
      )}
      {dash && state === "Błąd filmu" && (
        <p role="alert">
          {lang === "en"
            ? "MPEG-DASH playback failed."
            : "Nie można odtworzyć MPEG-DASH."}{" "}
          <a href="#hls">{lang === "en" ? "Switch to HLS" : "Wybierz HLS"}</a>
        </p>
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
