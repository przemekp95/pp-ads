export function priceForDecision(
  settings: { budget: number; cpm: number; cap: number; daily?: number },
  used: number,
  hits: number,
  dailyUsed = 0,
) {
  if (hits >= settings.cap) return { reason: "Limit sesji", code: "cap" };
  // 1 grosz = 10 000 micro-PLN, CPM covers 1000 impressions.
  const cost = settings.cpm * 10;
  if (used + cost > settings.budget)
    return { reason: "Brak budżetu", code: "budget" };
  if (settings.daily !== undefined && dailyUsed + cost > settings.daily)
    return { reason: "Limit dzienny", code: "daily" };
  return { cost };
}
export function periodGrosz(charges: Iterable<number>) {
  let total = 0n;
  for (const charge of charges) {
    if (!Number.isSafeInteger(charge) || charge < 0)
      throw new RangeError("Invalid micro-PLN amount");
    total += BigInt(charge);
  }
  const rounded = (total + 5000n) / 10000n;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError("Period overflow");
  return Number(rounded);
}

export function quote(...args: Parameters<typeof priceForDecision>) {
  const value = priceForDecision(...args);
  return value.reason ? { reason: value.reason } : { cost: value.cost };
}
