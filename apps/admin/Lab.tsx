import { useEffect, useState } from "react";
import { Rolls, HlsPlayer } from "./stream/index.js";
import "./lab.css";

type Status = {
  ads: boolean;
  hub: boolean;
  stream: boolean;
  vast?: { duration: string; creatives: number };
};
const receipts = new Set([
  "Pierwsza klatka",
  "Rezerwacja",
  "Playlista HLS",
  "Reklama niedostępna",
  "Brak reklamy",
  "Zwolniono rezerwację",
  "Duplikat · bez dopłaty",
  "Zaksięgowano",
  "Sprawdź stan w raporcie",
  "Bez opłaty",
  "Do uzgodnienia",
  "Brak potwierdzenia",
]);
function summary(text: string) {
  const segments = [...text.matchAll(/^#EXTINF:(\d+(?:\.\d+)?),/gm)];
  const seconds = segments.reduce((sum, m) => sum + Number(m[1]), 0);
  return segments.length
    ? `${segments.length} seg. · ${Number(seconds.toFixed(2))} s`
    : "Brak segmentów";
}
function trace(id: unknown) {
  return typeof id === "string" && /^[a-f0-9]{32}$/.test(id) ? id : undefined;
}
type Entry = {
  id: number;
  time: string;
  label: string;
  trace?: string;
  oracle?: string;
};
function Session({ hls }: { hls: boolean }) {
  const [events, setEvents] = useState<Entry[]>([]);
  const [playlist, setPlaylist] = useState("");
  useEffect(() => {
    let seq = 0;
    function receive(e: Event) {
      if (!(e instanceof CustomEvent)) return;
      const d = e.detail;
      if (
        !["pre-roll", "mid-roll", "post-roll", "HLS"].includes(d?.kind) ||
        !receipts.has(d.message)
      )
        return;
      if (hls && typeof d.playlist === "string")
        setPlaylist(summary(d.playlist));
      const entry: Entry = {
        id: ++seq,
        time: new Date().toLocaleTimeString("pl-PL"),
        label: `${d.kind} · ${d.message}`,
        trace: trace(d.traceId),
      };
      if (
        Number.isSafeInteger(d.spentMicros) &&
        Number.isSafeInteger(d.count) &&
        typeof d.reconciled === "boolean"
      ) {
        entry.oracle =
          d.kind +
          " · suma kampanii · " +
          d.count +
          " emisji · " +
          (d.spentMicros / 1000000).toLocaleString("pl-PL", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 6,
          }) +
          " zł · " +
          (d.reconciled ? "uzgodniono" : "do uzgodnienia");
      }
      setEvents((previous) => [entry, ...previous.slice(0, 49)]);
    }
    function reset() {
      setEvents([]);
      setPlaylist("");
    }
    window.addEventListener("pp:session-start", reset);
    window.addEventListener("pp:player", receive);
    return () => {
      window.removeEventListener("pp:session-start", reset);
      window.removeEventListener("pp:player", receive);
    };
  }, [hls]);
  return (
    <div className="lab-body">
      {hls ? <HlsPlayer lab /> : <Rolls lab />}
      <aside aria-label="Diagnostyka seansu">
        <dl>
          <dt>Oracle</dt>
          <dd>
            {events.find((e) => e.oracle)?.oracle ??
              "Brak potwierdzenia wydatku"}
          </dd>
          <dt>HLS</dt>
          <dd>{hls ? playlist || "Uruchom seans" : "Dostępne w SSAI"}</dd>
          <dt>Trace</dt>
          <dd>
            <code>
              {events.find((e) => e.trace)?.trace ?? "Brak ID żądania"}
            </code>
          </dd>
        </dl>
        <h2>Oś zdarzeń</h2>
        {!events.length && (
          <p>Tu zobaczysz zdarzenia pre-roll, mid-roll i post-roll.</p>
        )}
        <ol aria-live="polite">
          {events.map((event) => (
            <li key={event.id}>
              <time>{event.time}</time>
              <span>{event.label}</span>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

export function Lab({ hls }: { hls: boolean }) {
  const [state, setState] = useState<
    Status | "loading" | "error" | "denied" | "stale"
  >("loading");
  const [retry, refresh] = useState(0);
  useEffect(() => {
    if (retry)
      setState((previous) => (previous === "error" ? "loading" : previous));
    const controller = new AbortController();
    let timer: number;
    async function check() {
      try {
        const r = await fetch("/api/lab", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(3500),
          ]),
        });
        if ([401, 403, 404].includes(r.status)) {
          if (!controller.signal.aborted) setState("denied");
          return;
        }
        if (!r.ok) throw Error();
        const data = await r.json();
        if (
          typeof data.hub !== "boolean" ||
          typeof data.ads !== "boolean" ||
          typeof data.stream !== "boolean"
        )
          throw Error();
        if (!controller.signal.aborted) {
          setState(data);
          timer = window.setTimeout(check, 5000);
        }
      } catch {
        if (!controller.signal.aborted)
          setState((previous) =>
            typeof previous === "object" || previous === "stale"
              ? "stale"
              : "error",
          );
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [retry]);
  const vast = typeof state === "object" ? state.vast : null;
  return (
    <div className="lab">
      <div className="lab-top">
        <h1>PP Ads Lab</h1>
        <a href="#lab" aria-current={!hls ? "page" : undefined}>
          CSAI
        </a>
        <a href="#lab-hls" aria-current={hls ? "page" : undefined}>
          SSAI
        </a>
        {typeof state === "object" && (
          <div role="status">
            {Object.entries({
              Stream: state.stream,
              Ads: state.ads,
              Hub: state.hub,
            }).map(([name, ok]) => (
              <span key={name} data-up={ok}>
                {name} {ok ? "online" : "offline"}
              </span>
            ))}
          </div>
        )}
      </div>
      {(state === "error" || state === "stale") && (
        <p>
          Nie można sprawdzić stanu usług.{" "}
          <button type="button" onClick={() => refresh((n) => n + 1)}>
            Ponów
          </button>
        </p>
      )}
      {state === "denied" ? (
        <p>Lab jest niedostępny w tym profilu.</p>
      ) : state === "loading" ? (
        <p>Sprawdzam dostęp…</p>
      ) : state === "error" ? null : (
        <>
          <Session hls={hls} key={String(hls)} />
          <p className="lab-vast">
            VAST · osobny szablon demonstracyjny ·{" "}
            {vast &&
            typeof vast.duration === "string" &&
            /^\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(vast.duration) &&
            Number.isSafeInteger(vast.creatives)
              ? `kreacje ${vast.creatives} · ${vast.duration}`
              : "brak danych"}
          </p>
        </>
      )}
    </div>
  );
}
