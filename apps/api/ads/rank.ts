import { pacing } from "./pacing.js";
import { createHash } from "node:crypto";
import { priceForDecision } from "./quote.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";
import type { House } from "../../../packages/contracts/house.js";
export type Candidate = {
  house: Omit<House, "name" | "url" | "actor" | "author" | "updated">;
  spent: number;
  dailySpent: number;
  contacts: number;
  resumedAtMs?: number;
  spentAtResumeMicros?: number;
};
export function rank(
  context: BreakContext,
  candidates: Candidate[],
  now: number,
): Outcome {
  if (
    !Number.isSafeInteger(now) ||
    context.publisher !== "PP Stream" ||
    !context.rights ||
    context.scope !== "session" ||
    !context.session ||
    !(context.expires > now)
  )
    return { result: { fill: false }, reason: "invalid_context" };
  // House upload accepts only ten-second VP9 spots.
  if (!(context.maxSeconds >= 10) || !context.codecs.includes("vp9"))
    return { result: { fill: false }, reason: "incompatible_media" };
  let reason = "no_eligible_campaign";
  function reject(code: string) {
    reason = code;
    return false;
  }
  const eligible = candidates.filter(
    ({ house: h, spent, dailySpent, contacts }) => {
      if (h.status !== "running" || !h.spot) return reject("inactive");
      if (h.publisher !== context.publisher || h.content !== context.content)
        return reject("content");
      if (h.category !== context.category) return reject("category");
      if (h.placement !== context.placement) return reject("placement");
      if (!(Date.parse(h.start) <= now && now < Date.parse(h.end)))
        return reject("window");
      if (context.evidence === "ssai" && Date.parse(h.end) < context.expires)
        return reject("reservation_window");
      if (
        ![spent, dailySpent, contacts].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        )
      )
        return false;
      const price = priceForDecision(h, spent, contacts, dailySpent);
      if (price.cost !== undefined) return true;
      return reject(price.code ?? "invalid_balance");
    },
  );
  let best:
    { house: Candidate["house"]; gap: number; tie?: Buffer } | undefined;
  for (const { house, spent, resumedAtMs, spentAtResumeMicros } of eligible) {
    let planned = house.budget;
    if (house.pace === "even") {
      const curve = pacing({
        startMs: Date.parse(house.start),
        endMs: Date.parse(house.end),
        nowMs: now,
        budgetMicros: house.budget,
        spentMicros: spent,
        costMicros: house.cpm * 10,
        resumedAtMs,
        spentAtResumeMicros,
      });
      if (!curve.allowed) {
        reason = "pacing";
        continue;
      }
      planned = curve.targetMicros;
    }
    const gap = planned - spent;
    const comparison = best
      ? house.priority - best.house.priority || gap - best.gap
      : 1;
    if (!best || comparison > 0) best = { house, gap };
    else if (comparison === 0) {
      const digest = (id: string) =>
        createHash("sha256").update(context.occurrence).update(id).digest();
      best.tie ??= digest(best.house.id);
      const tie = digest(house.id);
      if (tie.compare(best.tie) < 0) best = { house, gap, tie };
    }
  }
  const house = best?.house;
  if (!house?.spot) return { result: { fill: false }, reason };
  return {
    result: {
      fill: true,
      campaign: house.id,
      version: house.version,
      spot: house.spot,
    },
    reason: "selected",
  };
}
