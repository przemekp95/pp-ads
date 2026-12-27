type PaceInput = {
  startMs: number;
  endMs: number;
  nowMs: number;
  budgetMicros: number;
  spentMicros: number;
  costMicros: number;
  resumedAtMs?: number;
  spentAtResumeMicros?: number;
};

export function pacing(input: PaceInput) {
  const {
    startMs,
    endMs,
    nowMs,
    budgetMicros,
    spentMicros,
    costMicros,
    resumedAtMs: origin = startMs,
    spentAtResumeMicros: baseline = 0,
  } = input;
  const duration = endMs - origin;
  if (
    ![
      startMs,
      endMs,
      nowMs,
      budgetMicros,
      spentMicros,
      costMicros,
      origin,
      baseline,
      duration,
    ].every(Number.isSafeInteger) ||
    origin < startMs ||
    duration <= 0 ||
    costMicros <= 0 ||
    spentMicros < 0 ||
    baseline < 0 ||
    baseline > budgetMicros ||
    spentMicros > budgetMicros ||
    (input.resumedAtMs === undefined) !==
      (input.spentAtResumeMicros === undefined)
  )
    throw new RangeError("Invalid pacing interval or balance");

  const elapsed = Math.max(0, Math.min(duration, nowMs - origin));
  const remaining = BigInt(budgetMicros - baseline);
  const targetMicros =
    baseline + Number((remaining * BigInt(elapsed)) / BigInt(duration));
  // Project the observed rate since the latest resume. Expired holds can reduce spend.
  const projected =
    elapsed === 0
      ? remaining
      : (BigInt(Math.max(0, spentMicros - baseline)) * BigInt(duration)) /
        BigInt(elapsed);
  const forecastMicros =
    elapsed === duration || (elapsed > 0 && spentMicros < baseline)
      ? spentMicros
      : baseline + Number(projected > remaining ? remaining : projected);
  return {
    allowed:
      nowMs >= origin &&
      nowMs < endMs &&
      spentMicros <= targetMicros &&
      costMicros <= budgetMicros - spentMicros,
    targetMicros,
    forecastMicros,
    underdelivery: forecastMicros < budgetMicros,
  };
}
