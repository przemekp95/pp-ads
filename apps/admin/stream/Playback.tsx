import { useEffect, useRef } from "react";
import { Play } from "lucide-react";
import type { Signed } from "../../../packages/contracts/break.js";
export type Placement = "pre-roll" | "mid-roll" | "post-roll";
type Receipt = { spentMicros: number; count: number; reconciled: boolean };
export function emit(
  kind: Placement | "HLS",
  message: string,
  response?: Response,
  playlist?: string,
  receipt?: Receipt,
) {
  const trace = response?.headers.get("X-Request-Id");
  const traceId = trace && /^[a-f0-9]{32}$/.test(trace) ? trace : undefined;
  const totals =
    receipt &&
    Number.isSafeInteger(receipt.spentMicros) &&
    Number.isSafeInteger(receipt.count) &&
    typeof receipt.reconciled === "boolean"
      ? {
          spentMicros: receipt.spentMicros,
          count: receipt.count,
          reconciled: receipt.reconciled,
        }
      : {};
  window.dispatchEvent(
    new CustomEvent("pp:player", {
      detail: { kind, message, traceId, playlist, ...totals },
    }),
  );
}
export async function post(
  path: string,
  body: unknown,
  signal: AbortSignal,
  options: { keepalive?: boolean; resume?: boolean } = {},
) {
  const response = await fetch(`/api/v1/${path}`, {
    method: "POST",
    keepalive: options.keepalive,
    headers: {
      "Content-Type": "application/json",
      ...(options.resume ? { "x-pp-resume": "1" } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw Error();
  return response;
}
export async function settle(
  signed: Signed,
  seen: boolean,
  drop: boolean,
  kind: Placement,
  report: () => boolean,
) {
  for (let i = 0; i < 2; i++) {
    try {
      const response = await post(
        seen ? "decisions/confirm" : "decisions/release",
        signed,
        AbortSignal.timeout(2000),
        { keepalive: seen && signed.context?.evidence === "ssai" && i === 0 },
      );
      const result = await response.json();
      if (drop && seen && !i) continue;
      if (report()) {
        if (result.state === "spent")
          emit(
            kind,
            result.duplicate ? "Duplikat · bez dopłaty" : "Zaksięgowano",
            response,
            undefined,
            result,
          );
        else
          emit(
            kind,
            result.state === "released"
              ? "Zwolniono rezerwację"
              : result.state === "expired"
                ? "Bez opłaty"
                : "Do uzgodnienia",
            response,
          );
      }
      return;
    } catch {
      /* Retry the identical occurrence after a lost response. */
    }
  }
  if (report()) emit(kind, "Brak potwierdzenia");
}
// Position alone also advances on seeks. Require one continuous played range.
export function playedThrough(played: TimeRanges, start: number, end: number) {
  for (let i = 0; i < played.length; i++) {
    if (played.start(i) <= start + 0.001 && played.end(i) >= end - 0.001)
      return true;
  }
  return false;
}

export function confirmSpot(
  signed: Signed,
  drop: boolean,
  kind: Placement,
  report: () => boolean,
  completed: () => Signed = () => signed,
  serialize?: (confirmation: Promise<void>) => () => Promise<void>,
) {
  const confirmation = settle(signed, true, drop, kind, report);
  const barrier = serialize?.(confirmation);
  let sent = false;
  return async () => {
    if (sent) return;
    sent = true;
    // Serialize the two writes even when a short spot ends during an ACK retry.
    // Ads validates the spent state if both confirmation responses were lost.
    const payload = completed();
    await (barrier?.() ?? confirmation);
    for (let i = 0; i < 2; i++) {
      try {
        const response = await post(
          "decisions/complete",
          payload,
          AbortSignal.timeout(2000),
        );
        const result = await response.json();
        if (result.completed === true) return;
        if (result.verdict === "review") {
          if (report()) emit(kind, "Zakończenie do weryfikacji");
          return;
        }
      } catch {
        // Best effort only. Never delay film playback or repeat billing.
      }
    }
    if (report()) emit(kind, "Brak potwierdzenia");
  };
}

export function PosterStart({
  start,
  label = "Rozpocznij seans",
}: {
  start: () => void;
  label?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = ref.current;
    const active = document.activeElement;
    if (
      active instanceof HTMLVideoElement &&
      button?.parentElement === active.parentElement
    )
      button?.focus({ preventScroll: true });
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      className="center"
      style={{
        width: "auto",
        borderRadius: 32,
        background: "#0b1229d9",
        paddingInline: 20,
      }}
      onClick={start}
    >
      <Play aria-hidden="true" fill="currentColor" />
      {label}
    </button>
  );
}
export type PlayerProps = { lab?: boolean; lang?: "pl" | "en" };
const states = {
  Gotowy: "Ready",
  "Ładowanie…": "Loading…",
  "Koniec filmu": "End of film",
  "Film · Orbita": "Film · Orbita",
  "Błąd filmu": "Film playback failed",
  "Przygotowanie HLS…": "Preparing HLS…",
  Koniec: "Finished",
  "Film · Orbita · bez HLS": "Film · Orbita · without HLS",
  "Uruchom film w odtwarzaczu": "Press play in the player",
  Reklama: "Ad",
};
export type PlayerState =
  | keyof typeof states
  | `Decyzja · ${Placement}`
  | `Reklama · ${Placement | "pre" | "mid" | "post"}`;
function englishState(state: PlayerState) {
  if (state in states) return states[state as keyof typeof states];
  return state
    .replace(/^Reklama · /, "Ad · ")
    .replace(/^Decyzja · /, "Decision · ");
}
export function PlaybackBar({
  state,
  lang,
  busy,
  loss,
  simulate,
}: {
  state: PlayerState;
  lang: PlayerProps["lang"];
  busy: boolean;
  loss: boolean;
  simulate?: (value: boolean) => void;
}) {
  return (
    <div className="bar">
      <span aria-live="polite">
        {lang === "en" ? englishState(state) : state}
      </span>
      {simulate && (
        <label>
          <input
            disabled={busy}
            type="checkbox"
            checked={loss}
            onChange={(e) => simulate(e.target.checked)}
          />{" "}
          {lang === "en"
            ? "Simulate response loss"
            : "Symuluj utratę odpowiedzi"}
        </label>
      )}
    </div>
  );
}
