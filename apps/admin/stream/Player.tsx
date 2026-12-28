import { t } from "./language.js";
import { decision, impressionUrl } from "../../../packages/contracts/index.js";
import { Play, MonitorPlay, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isFill, type Signed } from "../../../packages/contracts/break.js";

import { PosterStart, englishState, type PlayerState } from "./Playback.js";
async function avodSpot(video: HTMLVideoElement) {
  const signal = AbortSignal.timeout(3000);
  async function post(path: string, body: unknown) {
    const response = await fetch(`/api/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw Error();
    return response;
  }
  const signed: Signed = await (
    await post("stream/break", {
      vp9: Boolean(video.canPlayType('video/webm; codecs="vp9"')),
    })
  ).json();
  const result: unknown = await (await post("decisions", signed)).json();
  if (!isFill(result)) return;
  return (await post("decisions/media", signed)).blob();
}

export function Player({
  stream,
  avod = false,
  spotOnly = false,
}: {
  stream: boolean;
  avod?: boolean;
  spotOnly?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [viewer, choose] = useState("A");
  const [xml, show] = useState("");
  const [state, status] = useState<PlayerState>("Gotowy");
  const [busy, lock] = useState(false);
  const [reason, why] = useState<[string, string]>();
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
          why(["Odrzucone potwierdzenie", "Confirmation rejected"]);
          return;
        }
        if (drop && attempt === 0) continue;
        const result = await response.json();
        why(
          result.duplicate
            ? ["Duplikat · bez dopłaty", "Duplicate · no extra charge"]
            : ["Zaksięgowano", "Charge posted"],
        );
        return;
      } catch {
        if (attempt === 1) why(["Brak potwierdzenia", "No confirmation"]);
      }
    }
  }
  const cleanup = useRef(() => {});
  useEffect(() => () => cleanup.current(), []);
  function film() {
    cleanup.current();
    const v = video.current;
    if (!v) return;
    if (spotOnly) {
      v.pause();
      v.removeAttribute("src");
      v.load();
      status("Koniec podglądu");
      lock(false);
      return;
    }
    v.onended = () => status("Koniec filmu");
    v.onerror = () => status("Błąd filmu");
    v.src = "/media/film.webm";
    status("Film · Orbita");
    lock(false);
    void v.play().catch(() => status("Uruchom film w odtwarzaczu"));
  }
  async function start() {
    const v = video.current;
    if (!v || busy) return;
    v.focus({ preventScroll: true });
    v.pause();
    v.onended = null;
    lock(true);
    show("");
    status(stream ? "Ładowanie…" : "Decyzja…");
    why(undefined);
    try {
      let media: string;
      let url: string | undefined;
      if (avod) {
        const spot = await avodSpot(v);
        if (v !== video.current) return;
        if (!spot) return film();
        media = URL.createObjectURL(spot);
      } else {
        const r = await fetch("/api/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ viewer }),
          signal: AbortSignal.timeout(400),
        });
        if (!r.ok || v !== video.current) throw Error();
        const data = decision(await r.json());
        if (data.reason !== undefined) {
          const reasons = new Map([
            ["Limit sesji", "Session limit reached"],
            ["Brak budżetu", "Insufficient budget"],
            ["Limit dzienny", "Daily limit reached"],
          ]);
          why([data.reason, reasons.get(data.reason) ?? "No ad available"]);
          return film();
        }
        const doc = new DOMParser().parseFromString(
          data.xml,
          "application/xml",
        );
        const file = doc.querySelector("MediaFile")?.textContent;
        if (file !== `${location.origin}/media/spot.webm`) throw Error();

        why(["Rezerwacja", "Reservation"]);
        media = file;
        url = impressionUrl(
          doc.querySelector("Impression")?.textContent,
          location.origin,
        );
        for (const tag of doc.querySelectorAll("Impression, AdServingId"))
          tag.textContent = "[redacted]";
        show(new XMLSerializer().serializeToString(doc));
      }
      status(avod ? "Reklama" : "Reklama · 10 s");
      v.src = media;
      let active = true;
      let timer: number;
      const arm = () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          why(["Przekroczono czas oczekiwania na spot", "Ad timed out"]);
          film();
        }, 3000);
      };
      const frame = avod
        ? undefined
        : v.requestVideoFrameCallback(() => {
            if (
              url &&
              active &&
              v === video.current &&
              v.currentSrc === media
            ) {
              remember(url);
              void confirm(url, loss);
            }
          });
      cleanup.current = () => {
        active = false;
        clearTimeout(timer);
        if (frame !== undefined) v.cancelVideoFrameCallback(frame);
        if (avod) URL.revokeObjectURL(media);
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
      why(["Brak odpowiedzi", "No response"]);
      film();
    }
  }
  return (
    <section className="player">
      <h2>
        <MonitorPlay />
        {t("Podgląd emisji", "Playback preview")}{" "}
        <span>{avod ? "AVOD · Pre-roll" : "CSAI · Pre-roll 10 s"}</span>
      </h2>
      <div className="screen">
        <video
          tabIndex={state === "Gotowy" ? -1 : 0}
          controls={
            state !== "Gotowy" &&
            state !== "Koniec podglądu" &&
            state !== "Koniec filmu" &&
            state !== "Błąd filmu"
          }
          muted
          playsInline
          ref={video}
          preload="metadata"
          poster="/orbita.svg"
          aria-label="Orbita"
        />
        {stream && ["Gotowy", "Koniec filmu", "Błąd filmu"].includes(state) && (
          <PosterStart start={start} />
        )}
      </div>
      <div className="bar">
        {!stream && !avod && (
          <select
            aria-label={t("Sesja", "Session")}
            disabled={busy}
            value={viewer}
            onChange={(e) => choose(e.target.value)}
          >
            {["A", "B", "C"].map((s) => (
              <option key={s} value={s}>
                {t("Sesja", "Session")} {s}
              </option>
            ))}
          </select>
        )}
        {!stream && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={start}
          >
            <Play fill="currentColor" />
            {t("Odtwórz", "Play")}
          </button>
        )}
        <span aria-live="polite">
          {t(state, englishState(state))}
          {!stream && reason ? ` · ${t(...reason)}` : ""}
        </span>
      </div>
      {!stream && !avod && (
        <div className="bar extras">
          <label>
            <input
              type="checkbox"
              checked={loss}
              disabled={busy}
              onChange={(e) => simulate(e.target.checked)}
            />{" "}
            {t("Symuluj utratę odpowiedzi", "Simulate response loss")}
          </label>
          <button
            type="button"
            className="retry"
            disabled={!last || busy}
            onClick={() => confirm(last)}
          >
            <RefreshCw />
            {t("Ponów potwierdzenie", "Retry confirmation")}
          </button>
        </div>
      )}
      {stream && (
        <div className="info">
          <strong>{t("O filmie", "About the film")}</strong>
          {t(
            "Trzy planety krążą wokół wspólnej gwiazdy. Krótka animacja PP Solutions o rytmie ruchu orbitalnego.",
            "Three planets orbit a single star. A short animation by PP Solutions about the rhythm of orbital motion.",
          )}
        </div>
      )}
      {!stream && xml && (
        <details className="xml">
          <summary>VAST 4.3</summary>
          <pre>{xml.replaceAll("[redacted]", t("[ukryto]", "[redacted]"))}</pre>
        </details>
      )}
    </section>
  );
}
