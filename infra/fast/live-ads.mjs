const segmentMs = 2000;
const validId = (value) =>
  typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const aligned = (ms) =>
  Number.isSafeInteger(ms) && ms >= 0 && ms % segmentMs === 0;

// An invalid marker cannot define a safe replacement interval. A missing or
// unusable creative, in contrast, leaves a known interval to cover with slate.
function select(marker, decision) {
  const { id, startMs, endMs } = marker ?? {};
  const length = endMs - startMs;
  if (
    !validId(id) ||
    !aligned(startMs) ||
    !aligned(endMs) ||
    length <= 0 ||
    length > 120000
  )
    throw new RangeError("Invalid live break");
  const { id: creative, durationMs } = decision ?? {};
  const duration =
    validId(creative) && aligned(durationMs) && durationMs <= length
      ? durationMs
      : 0;
  return Array.from({ length: length / segmentMs }, (_, index) => {
    const offset = index * segmentMs;
    const ad = offset < duration;
    return Object.freeze({
      kind: ad ? "ad" : "slate",
      id: ad ? creative : id,
      startMs: startMs + offset,
      endMs: startMs + offset + segmentMs,
    });
  });
}

// One synthetic session. Only the decoder calls frame with an original selected
// segment. Units are observations, never money or evidence of real playback.
export function createLedger() {
  const records = new Map();
  const plans = new Map();
  return {
    fillBreak(marker, decision) {
      const { id, startMs, endMs } = marker ?? {};
      const existing = plans.get(id);
      if (existing) {
        if (existing.startMs !== startMs || existing.endMs !== endMs)
          throw new RangeError("Conflicting live break");
        return existing.segments;
      }
      const segments = Object.freeze(select({ id, startMs, endMs }, decision));
      plans.set(id, { id, startMs, endMs, segments });
      return segments;
    },
    frame(marker, segment) {
      const origin = plans.get(marker?.id);
      if (
        !origin ||
        origin.startMs !== marker.startMs ||
        origin.endMs !== marker.endMs ||
        records.has(origin.id) ||
        segment?.kind !== "ad" ||
        origin.segments[(segment.startMs - origin.startMs) / segmentMs] !==
          segment
      )
        return null;
      const entry = Object.freeze({
        markerId: origin.id,
        decisionId: segment.id,
        entryId: `sim:${origin.id}`,
        startMs: segment.startMs,
        units: 1,
      });
      records.set(origin.id, entry);
      return entry;
    },
    entries: () => [...records.values()],
  };
}
