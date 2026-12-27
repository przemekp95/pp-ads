import { localPool } from "./pools.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";

// Process-local lock predictions only. Never store session data or eligibility.
const hints = new Map<string, { id: string; stamp: number; draft?: Outcome }>();
let hits = 0,
  misses = 0,
  stale = 0;
export function hintMetrics() {
  return [
    `pp_campaign_hint_hits_total ${hits}`,
    `pp_campaign_hint_misses_total ${misses}`,
    `pp_campaign_hint_stale_total ${stale}`,
    `pp_campaign_hint_entries ${hints.size}`,
  ].join("\n");
}

export function hintKey(ctx: BreakContext) {
  if (
    process.env.PP_ADS_HINT_CACHE !== "1" ||
    !ctx.rights ||
    ctx.scope !== "session" ||
    !ctx.session ||
    ctx.maxSeconds < 10 ||
    !ctx.codecs.includes("vp9")
  )
    return;
  const key = JSON.stringify([
    ctx.publisher,
    ctx.content,
    ctx.category,
    ctx.placement,
    localPool(ctx.session),
  ]);
  if (key.length <= 1024) return key;
}
export function lookupHint(key: string, now: number) {
  const entry = hints.get(key);
  if (entry && now >= entry.stamp && now - entry.stamp < 1000) {
    hits++;
    return entry.id;
  }
  misses++;
  hints.delete(key);
}
export function discardHint(key: string, id: string) {
  stale++;
  if (hints.get(key)?.id === id) hints.delete(key);
}
export function draftHint(key: string, id: string) {
  const entry = hints.get(key);
  return entry?.id === id ? entry.draft : undefined;
}
export function rememberHint(
  key: string,
  id: string,
  stamp: number,
  draft?: Outcome,
) {
  hints.delete(key);
  if (hints.size >= 256) {
    const oldest = hints.keys().next().value;
    if (oldest !== undefined) hints.delete(oldest);
  }
  hints.set(key, {
    id,
    stamp,
    draft: draft && { result: { ...draft.result }, reason: draft.reason },
  });
}
