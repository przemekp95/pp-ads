import { createHash } from "node:crypto";
import { quote } from "./quote.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";
import type { House } from "../../../packages/contracts/house.js";
export type Candidate = {
  house: House;
  spent: number;
  dailySpent: number;
  contacts: number;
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
  const eligible = candidates.filter(
    ({ house: h, spent, dailySpent, contacts }) => {
      if (
        h.status !== "running" ||
        !h.spot ||
        !(Date.parse(h.start) <= now && now < Date.parse(h.end))
      )
        return false;
      if (
        h.publisher !== context.publisher ||
        h.content !== context.content ||
        h.category !== context.category ||
        h.placement !== context.placement
      )
        return false;
      if (
        ![spent, dailySpent, contacts].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        )
      )
        return false;
      const { cost } = quote(h, spent, contacts);
      return cost !== undefined && dailySpent + cost <= h.daily;
    },
  );
  const ranked = eligible.map(({ house, spent }) => {
    const start = Date.parse(house.start);
    // Round down once, in micro-PLN. The product can exceed MAX_SAFE_INTEGER.
    const planned =
      house.pace === "fast"
        ? house.budget
        : Number(
            (BigInt(house.budget) * BigInt(now - start)) /
              BigInt(Date.parse(house.end) - start),
          );
    const tie = createHash("sha256")
      .update(context.occurrence)
      .update(house.id)
      .digest();
    return { house, gap: planned - spent, tie };
  });
  ranked.sort(
    (a, b) =>
      b.house.priority - a.house.priority ||
      b.gap - a.gap ||
      a.tie.compare(b.tie),
  );
  const house = ranked[0]?.house;
  if (!house?.spot)
    return { result: { fill: false }, reason: "no_eligible_campaign" };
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
