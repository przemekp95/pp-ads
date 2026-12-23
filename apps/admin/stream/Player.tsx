import { decision, impressionUrl } from "../../../packages/contracts/index.js";
import { Play, MonitorPlay, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
export function Player({ stream }: { stream: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [viewer, choose] = useState("A");
  const [xml, show] = useState("");
  const [state, status] = useState("Gotowy");
  const [busy, lock] = useState(false);
  const [reason, why] = useState("");
  const [last, remember] = useState("");
  const [loss, simulate] = useState(false);
  async function confirm(url: string, drop = false) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, {
          method: "POST",
          signal: AbortSignal.timeout(2000),
        });
        if (!response.ok) {
          why("Odrzucone potwierdzenie");
          return;
        }
        if (drop && attempt === 0) continue;
        const result = await response.json();
        why(result.duplicate ? "Duplikat · bez dopłaty" : "Zaksięgowano");
        return;
      } catch {
        if (attempt === 1) why("Brak potwierdzenia");
      }
    }
  }
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  function film() {
    cleanup.current();
    const v = video.current;
    if (!v) return;
    v.onended = null;
    v.onerror = () => status("Błąd filmu");
    v.src = "/media/film.webm";
    status("Film · Orbita");
    lock(false);
    void v.play().catch(() => status("Uruchom film w odtwarzaczu"));
  }
  async function start() {
    const v = video.current;
    if (!v || busy) return;
    v.pause();
    lock(true);
    show("");
    status("Decyzja…");
    why("");
    try {
      const r = await fetch("/api/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ viewer }),
        signal: AbortSignal.timeout(400),
      });
      if (!r.ok || v !== video.current) throw Error();
      const data = decision(await r.json());
      if (data.reason !== undefined) {
        why(data.reason);
        return film();
      }
      const doc = new DOMParser().parseFromString(data.xml, "application/xml");
      const media = doc.querySelector("MediaFile")?.textContent;
      if (media !== `${location.origin}/media/spot.webm`) throw Error();
      show(data.xml);
      why("Rezerwacja");
      status("Reklama · 10 s");
      v.src = media;
      const url = impressionUrl(
        doc.querySelector("Impression")?.textContent,
        location.origin,
      );
      let active = true;
      let timer: number;
      const arm = () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          why("Przekroczono czas oczekiwania na spot");
          film();
        }, 3000);
      };
      const frame = v.requestVideoFrameCallback(() => {
        if (active && v === video.current && v.currentSrc === media) {
          remember(url);
          void confirm(url, loss);
        }
      });
      cleanup.current = () => {
        active = false;
        clearTimeout(timer);
        v.cancelVideoFrameCallback(frame);
        v.ontimeupdate = null;
        v.onpause = null;
        v.onplay = null;
        v.onended = null;
        v.onerror = null;
        cleanup.current = () => {};
      };
      v.ontimeupdate = () => {
        if (!v.paused) arm();
      };
      v.onpause = () => clearTimeout(timer);
      v.onplay = arm;
      arm();
      v.onended = film;
      v.onerror = film;
      try {
        await v.play();
      } catch {
        if (active) film();
      }
    } catch {
      why("Brak odpowiedzi");
      film();
    }
  }
  return (
    <section className="player">
      <h2>
        <MonitorPlay />
        Podgląd emisji <span>CSAI · Pre-roll 10 s</span>
      </h2>
      <div className="screen">
        <video
          controls={state !== "Gotowy"}
          muted
          playsInline
          ref={video}
          preload="metadata"
          poster="/orbita.svg"
          aria-label="Orbita"
        />
        {state === "Gotowy" && (
          <button
            type="button"
            aria-label="Rozpocznij seans"
            className="center"
            onClick={start}
          >
            <Play fill="currentColor" />
          </button>
        )}
      </div>
      <div className="bar">
        <select
          aria-label="Sesja"
          disabled={busy}
          value={viewer}
          onChange={(e) => choose(e.target.value)}
        >
          {["A", "B", "C"].map((s) => (
            <option key={s} value={s}>
              Sesja {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={start}
        >
          <Play fill="currentColor" />
          Odtwórz
        </button>
        <span aria-live="polite">
          {state}
          {!stream && reason ? ` · ${reason}` : ""}
        </span>
      </div>
      <div className="bar extras">
        <label>
          <input
            type="checkbox"
            checked={loss}
            disabled={busy}
            onChange={(e) => simulate(e.target.checked)}
          />{" "}
          Symuluj utratę odpowiedzi
        </label>
        <button
          type="button"
          className="retry"
          disabled={!last || busy}
          onClick={() => confirm(last)}
        >
          <RefreshCw />
          Ponów potwierdzenie
        </button>
      </div>
      {stream && (
        <div className="info">
          <strong>O filmie</strong>Trzy planety krążą wokół wspólnej gwiazdy.
          Krótka animacja PP Solutions o rytmie ruchu orbitalnego.
        </div>
      )}
      {xml && (
        <details className="xml">
          <summary>VAST 4.3</summary>
          <pre>{xml}</pre>
        </details>
      )}
    </section>
  );
}
