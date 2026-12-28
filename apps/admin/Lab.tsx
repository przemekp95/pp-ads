import {
  type Language,
  type Total,
  balance,
  receipts,
  previewHls,
  previewXml,
} from "./labLocale.js";
import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import { Ima, Rolls, HlsPlayer } from "./stream/index.js";
import "./lab.css";

type Status = {
  ads: boolean;
  hub: boolean;
  stream: boolean;
  vast?: { duration: string; creatives: number; xml: string };
};
function summary(text: string, en: boolean) {
  const segments = [...text.matchAll(/^#EXTINF:(\d+(?:\.\d+)?),/gm)];
  const seconds = segments.reduce((sum, m) => sum + Number(m[1]), 0);
  return segments.length
    ? `${segments.length} ${en ? (segments.length === 1 ? "segment" : "segments") : "seg."} · ${Number(seconds.toFixed(2))} s`
    : en
      ? "No segments"
      : "Brak segmentów";
}
function trace(id: unknown) {
  return typeof id === "string" && /^[a-f0-9]{32}$/.test(id) ? id : undefined;
}
type Entry = {
  id: number;
  time: Date;
  kind: string;
  message: keyof typeof receipts;
  trace?: string;
  oracle?: Total;
};
const pageSize = 50;
function Session({
  hls,
  lang,
  ima,
  xml,
}: {
  ima: boolean;
  xml?: string;
  hls: boolean;
  lang: Language;
}) {
  const en = lang === "en";
  const clock = useMemo(
    () => new Intl.DateTimeFormat(lang, { timeStyle: "medium" }),
    [lang],
  );
  const log = useRef<Entry[]>([]);
  const [events, setEvents] = useState<Entry[]>([]);
  const [oracle, setOracle] = useState<Total>();
  const [requestId, setRequestId] = useState<string>();
  const [paused, setPaused] = useState(false);
  // A new session and its first receipt can arrive before React renders.
  const live = useRef(true);
  const show = useCallback((end: number) => {
    const entries = log.current;
    live.current = end >= entries.length;
    setPaused(!live.current);
    setEvents(entries.slice(Math.max(0, end - pageSize), end).reverse());
  }, []);
  const [playlist, setPlaylist] = useState("");
  useEffect(() => {
    function receive(e: Event) {
      if (!(e instanceof CustomEvent)) return;
      const d = e.detail;
      if (
        !["pre-roll", "mid-roll", "post-roll", "HLS"].includes(d?.kind) ||
        typeof d.message !== "string" ||
        !Object.hasOwn(receipts, d.message)
      )
        return;
      if (hls && typeof d.playlist === "string")
        setPlaylist(previewHls(d.playlist));
      const entry: Entry = {
        id: log.current.length + 1,
        time: new Date(),
        kind: d.kind,
        message: d.message,
        trace: trace(d.traceId),
      };
      if (
        Number.isSafeInteger(d.spentMicros) &&
        Number.isSafeInteger(d.count) &&
        typeof d.reconciled === "boolean"
      ) {
        entry.oracle = {
          kind: d.kind,
          count: d.count,
          spentMicros: d.spentMicros,
          reconciled: d.reconciled,
        };
      }
      log.current.push(entry);
      if (entry.oracle) setOracle(entry.oracle);
      if (entry.trace) setRequestId(entry.trace);
      if (live.current) show(log.current.length);
    }
    function reset() {
      log.current = [];
      live.current = true;
      setPaused(false);
      setOracle(undefined);
      setRequestId(undefined);
      setEvents([]);
      setPlaylist("");
    }
    window.addEventListener("pp:session-start", reset);
    window.addEventListener("pp:player", receive);
    return () => {
      window.removeEventListener("pp:session-start", reset);
      window.removeEventListener("pp:player", receive);
    };
  }, [hls, show]);
  return (
    <div className="lab-body">
      {ima ? (
        <Ima en={en} xml={xml} />
      ) : hls ? (
        <HlsPlayer lab lang={lang} />
      ) : (
        <Rolls lab lang={lang} />
      )}
      <aside aria-label={en ? "Playback diagnostics" : "Diagnostyka seansu"}>
        <dl>
          <dt>Oracle</dt>
          <dd>{balance(oracle, lang)}</dd>
          <dt>HLS</dt>
          <dd>
            {hls ? (
              playlist ? (
                <details className="lab-hls">
                  <summary>
                    {en ? "Session manifest" : "Manifest seansu"} ·{" "}
                    {summary(playlist, en)}
                  </summary>
                  <pre>{playlist}</pre>
                </details>
              ) : en ? (
                "Start playback"
              ) : (
                "Uruchom seans"
              )
            ) : en ? (
              "Available in SSAI"
            ) : (
              "Dostępne w SSAI"
            )}
          </dd>
          <dt>Trace</dt>
          <dd>
            <code>
              {requestId ?? (en ? "No request ID" : "Brak ID żądania")}
            </code>
          </dd>
        </dl>
        <h2>{en ? "Event timeline" : "Oś zdarzeń"}</h2>
        {!events.length && (
          <p>
            {en
              ? ima
                ? "Start an online pre-roll test."
                : "Pre-roll, mid-roll and post-roll events will appear here."
              : ima
                ? "Uruchom test pre-roll online."
                : "Tu zobaczysz zdarzenia pre-roll, mid-roll i post-roll."}
          </p>
        )}
        {events.length > 0 && (
          <div className="lab-pages">
            {events[0].id > pageSize && (
              <button
                type="button"
                onClick={() => show(events[0].id - pageSize)}
              >
                {en ? "Older" : "Starsze"}
              </button>
            )}
            <span>
              {events.at(-1)?.id}–{events[0].id}
            </span>
            {paused && (
              <button
                type="button"
                onClick={() =>
                  show(Math.min(log.current.length, events[0].id + pageSize))
                }
              >
                {en ? "Newer" : "Nowsze"}
              </button>
            )}
          </div>
        )}
        <ol aria-live="polite">
          {events.map((event) => (
            <li data-kind={receipts[event.message][1]} key={event.id}>
              <time dateTime={event.time.toISOString()}>
                {clock.format(event.time)}
              </time>
              <span>
                {event.kind} · {en ? receipts[event.message][0] : event.message}
              </span>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

export function Lab({
  ima,
  hls,
  lang,
  change,
}: {
  hls: boolean;
  lang: Language;
  ima: boolean;
  change: (lang: Language) => void;
}) {
  const en = lang === "en";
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
  const xml = previewXml(vast?.xml);
  return (
    <div className="lab">
      <div className="lab-top">
        <h1>PP Ads Lab</h1>
        <a href="#lab" aria-current={!ima && !hls ? "page" : undefined}>
          CSAI
        </a>
        <a href="#lab-hls" aria-current={!ima && hls ? "page" : undefined}>
          SSAI
        </a>
        <a href="#lab-ima" aria-current={ima ? "page" : undefined}>
          Google IMA
        </a>
        <button
          type="button"
          lang="pl"
          aria-label="Polski"
          aria-pressed={!en}
          onClick={() => change("pl")}
        >
          PL
        </button>
        <button
          type="button"
          lang="en"
          aria-label="English"
          aria-pressed={en}
          onClick={() => change("en")}
        >
          EN
        </button>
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
          {en
            ? "Cannot check service status."
            : "Nie można sprawdzić stanu usług."}{" "}
          <button type="button" onClick={() => refresh((n) => n + 1)}>
            {en ? "Retry" : "Ponów"}
          </button>
        </p>
      )}
      {state === "denied" ? (
        <p>
          {en
            ? "Lab is unavailable in this profile."
            : "Lab jest niedostępny w tym profilu."}
        </p>
      ) : state === "loading" ? (
        <p>{en ? "Checking access…" : "Sprawdzam dostęp…"}</p>
      ) : state === "error" ? null : (
        <>
          <Session
            lang={lang}
            hls={hls && !ima}
            ima={ima}
            xml={xml}
            key={String(hls) + ima}
          />
          <details className="lab-vast">
            <summary>
              VAST XML ·{" "}
              {en ? "separate demo template" : "osobny szablon demonstracyjny"}{" "}
              ·{" "}
              {vast &&
              typeof vast.duration === "string" &&
              /^\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(vast.duration) &&
              Number.isSafeInteger(vast.creatives)
                ? `${en ? "Creatives" : "kreacje"} ${vast.creatives} · ${vast.duration}`
                : en
                  ? "No data"
                  : "brak danych"}
            </summary>
            {xml ? (
              <pre>{xml}</pre>
            ) : (
              <p>{en ? "XML unavailable" : "XML niedostępny"}</p>
            )}
          </details>
        </>
      )}
    </div>
  );
}
