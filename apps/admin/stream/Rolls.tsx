import { useEffect, useRef, useState } from "react";
import { type Signed, isFill } from "../../../packages/contracts/break.js";

type Placement = "pre-roll" | "mid-roll" | "post-roll";
async function post(path: string, body: unknown, signal: AbortSignal) {
  const response = await fetch("/api/v1/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw Error();
  return response;
}
async function settle(signed: Signed, seen: boolean, drop: boolean) {
  const action = seen ? "confirm" : "release";
  for (let i = 0; i < 2; i++) {
    try {
      const result = await (
        await post("decisions/" + action, signed, AbortSignal.timeout(2000))
      ).json();
      if (drop && seen && !i) continue;
      if (result.state === "released") return "Zwolniono rezerwację";
      if (result.state === "spent")
        return result.duplicate ? "Duplikat · bez dopłaty" : "Zaksięgowano";
      break;
    } catch {
      /* A lost response can follow a committed transaction. Retry the same occurrence. */
    }
  }
  return "Sprawdź stan w raporcie";
}

function playSpot(
  video: HTMLVideoElement,
  blob: Blob,
  signal: AbortSignal,
  onFrame: () => void,
) {
  return new Promise<void>((resolve) => {
    const url = URL.createObjectURL(blob);
    video.src = url;
    let timer: number;
    let done = false;
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      video.onended = video.onerror = video.ontimeupdate = null;
      video.cancelVideoFrameCallback(frame);
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve();
    }
    function arm() {
      clearTimeout(timer);
      timer = window.setTimeout(finish, 3500);
    }
    const frame = video.requestVideoFrameCallback(() => {
      if (!done && !signal.aborted && video.currentSrc === url) onFrame();
    });
    signal.addEventListener("abort", finish, { once: true });
    video.onended = video.onerror = finish;
    video.ontimeupdate = arm;
    arm();
    void video.play().catch(finish);
  });
}

export function Rolls() {
  const movie = useRef<HTMLVideoElement>(null),
    ad = useRef<HTMLVideoElement>(null);
  const [busy, lock] = useState(false),
    [loss, simulate] = useState(false);
  const [state, status] = useState("Gotowy");
  const [notes, setNotes] = useState<Partial<Record<Placement, string>>>({});
  const session = useRef<AbortController | null>(null);
  useEffect(() => () => session.current?.abort(), []);
  function start() {
    const film = movie.current,
      spot = ad.current;
    if (!film || !spot || busy) return;
    const controller = new AbortController();
    session.current = controller;
    const playback = crypto.randomUUID();
    const signal = controller.signal;
    lock(true);
    setNotes({});
    let mid = false;
    function end(message: string) {
      controller.abort();
      lock(false);
      status(message);
    }
    const run = async (placement: Placement) => {
      film.pause();
      status("Decyzja · " + placement);
      function note(value: string) {
        if (!signal.aborted)
          setNotes((old) => ({ ...old, [placement]: value }));
      }
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
      let reservation: Signed | undefined;
      try {
        const signed: Signed = await (
          await post(
            "stream/break",
            {
              vp9: Boolean(spot.canPlayType('video/webm; codecs="vp9"')),
              placement,
              session: playback,
            },
            timeout,
          )
        ).json();
        const decision: unknown = await (
          await post("decisions", signed, timeout)
        ).json();
        if (isFill(decision)) {
          reservation = signed;
          const blob = await (
            await post("decisions/media", signed, timeout)
          ).blob();
          if (signal.aborted) return;
          status("Reklama · " + placement);
          await playSpot(spot, blob, signal, () => {
            reservation = undefined;
            note("Pierwsza klatka");
            void settle(signed, true, loss).then(note);
          });
        } else note("Brak reklamy");
      } catch {
        note("Reklama niedostępna");
      } finally {
        if (reservation) void settle(reservation, false, false).then(note);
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
      if (film.currentTime >= film.duration / 2) mid = true;
    };
    film.ontimeupdate = () => {
      if (
        !mid &&
        !film.paused &&
        !film.seeking &&
        film.currentTime >= film.duration / 2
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
    film.src = "/media/film.webm";
    void run("pre-roll");
  }
  const showing = state.startsWith("Reklama");
  return (
    <section className="player">
      <h2>
        Orbita <span>CSAI · trzy przerwy</span>
      </h2>
      <div className="screen">
        <video
          ref={movie}
          aria-label="Orbita"
          playsInline
          muted
          controls={state === "Film · Orbita"}
          poster="/orbita.svg"
          style={{ display: showing ? "none" : "block" }}
        />
        <video
          ref={ad}
          aria-label="Reklama"
          playsInline
          muted
          style={{ display: showing ? "block" : "none" }}
        />
      </div>
      <div className="bar">
        <button
          className="primary"
          type="button"
          disabled={busy}
          onClick={() => {
            session.current?.abort();
            start();
          }}
        >
          Rozpocznij seans
        </button>
        <span aria-live="polite">{state}</span>
      </div>
      <div className="bar">
        <label>
          <input
            disabled={busy}
            type="checkbox"
            checked={loss}
            onChange={(e) => simulate(e.target.checked)}
          />{" "}
          Symuluj utratę odpowiedzi
        </label>
      </div>
      <ul aria-live="polite">
        {Object.entries(notes).map(([key, value]) => (
          <li key={key}>
            {key} · {value}
          </li>
        ))}
      </ul>
    </section>
  );
}
