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
export async function post(path: string, body: unknown, signal: AbortSignal) {
  const response = await fetch(`/api/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
export function PlaybackBar({
  state,
  busy,
  loss,
  simulate,
}: {
  state: string;
  busy: boolean;
  loss: boolean;
  simulate?: (value: boolean) => void;
}) {
  return (
    <div className="bar">
      <span aria-live="polite">{state}</span>
      {simulate && (
        <label>
          <input
            disabled={busy}
            type="checkbox"
            checked={loss}
            onChange={(e) => simulate(e.target.checked)}
          />{" "}
          Symuluj utratę odpowiedzi
        </label>
      )}
    </div>
  );
}
