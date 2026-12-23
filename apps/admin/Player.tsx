import { useRef, useState } from "react";
export function Player() {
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
  function film() {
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
      const data = await r.json();
      if (data.reason) {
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
      const url = doc.querySelector("Impression")?.textContent;
      if (!url?.startsWith(`${location.origin}/api/impression/`)) throw Error();
      v.requestVideoFrameCallback(() => {
        if (v === video.current && v.currentSrc === media) {
          remember(url);
          void confirm(url, loss);
        }
      });
      v.onended = film;
      v.onerror = film;
      await v.play();
    } catch {
      why("Brak odpowiedzi");
      film();
    }
  }
  return (
    <section>
      <p>02 / PP STREAM · CSAI</p>
      <video
        controls
        muted
        playsInline
        ref={video}
        preload="metadata"
        poster="/media/cover.jpg"
      />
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
          Odtwórz
        </button>
        <span aria-live="polite">
          {state} · {reason}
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
          disabled={!last || busy}
          onClick={() => confirm(last)}
        >
          Ponów potwierdzenie
        </button>
      </div>
      {xml && (
        <details>
          <summary>VAST 4.3</summary>
          <pre>{xml}</pre>
        </details>
      )}
    </section>
  );
}
