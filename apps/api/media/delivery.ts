type Decision = {
  state: "retry" | "dlq" | "quarantine" | "sent";
  nextAt: number | null;
};
export function decideDelivery(
  attempt: number,
  result: number | "schema" | "timeout",
  now: number,
  retryAfter?: string,
  random = Math.random,
): Decision {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 8)
    throw new RangeError("attempt");
  if (result === "schema") return { state: "quarantine", nextAt: null };
  if (typeof result === "number" && result >= 200 && result < 300)
    return { state: "sent", nextAt: null };
  if (
    attempt === 8 ||
    !(
      result === "timeout" ||
      result === 408 ||
      result === 429 ||
      (result >= 500 && result < 600)
    )
  )
    return { state: "dlq", nextAt: null };
  const deadline = retryDeadline(now, retryAfter);
  const jitter = 1 + Math.floor(random() * 1000 * 2 ** (attempt - 1));
  const nextAt = deadline + jitter;
  if (nextAt > 253402300799999) return { state: "dlq", nextAt: null };
  return { state: "retry", nextAt };
}
export function replayDelivery(
  row: { source: string; eventId: string; state: string; attempt: number },
  actor: string,
  reason: string,
  now: number,
) {
  if (row.state !== "dlq" || !actor.trim() || !reason.trim())
    throw new Error("invalid replay");
  const { source, eventId } = row;
  return {
    source,
    eventId,
    state: "retry" as const,
    attempt: 0,
    nextAt: now,
    audit: {
      actor,
      reason,
      at: now,
      source,
      eventId,
      priorAttempts: row.attempt,
    },
  };
}
import { createHash } from "node:crypto";
type Snapshot = ReadonlyMap<string, number>;
function checksum(snapshot: Snapshot) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        [...snapshot].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    )
    .digest("hex");
}
export function nightly(expected: Snapshot, actual: Snapshot) {
  const missing: string[] = [],
    changed: string[] = [],
    deletions: string[] = [];
  for (const [key, value] of expected) {
    if (!actual.has(key)) missing.push(key);
    else if (actual.get(key) !== value) changed.push(key);
  }
  for (const key of actual.keys()) if (!expected.has(key)) deletions.push(key);
  return {
    missing,
    changed,
    deletions,
    expectedHash: checksum(expected),
    actualHash: checksum(actual),
    expectedCount: expected.size,
    actualCount: actual.size,
  };
}

type Change = {
  seq: number;
  resource: string;
  version: number;
  deleted?: boolean;
};
export function hourly(
  cursor: number,
  through: number,
  changes: readonly Change[],
  actual: Snapshot,
) {
  if (
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    !Number.isSafeInteger(through) ||
    changes.length !== through - cursor
  )
    throw new Error("partial window");
  const latest = new Map<string, Change>();
  let position = cursor;
  for (const change of changes) {
    if (change.seq !== ++position) throw new Error("non-contiguous cursor");
    const previous = latest.get(change.resource);
    if (!previous || change.version > previous.version)
      latest.set(change.resource, change);
  }
  const expected = new Map<string, number>(),
    observed = new Map<string, number>();
  for (const [key, change] of latest) {
    if (!change.deleted) expected.set(key, change.version);
    const version = actual.get(key);
    if (version !== undefined) observed.set(key, version);
  }
  const diff = nightly(expected, observed);
  return {
    ...diff,
    cursor: diff.expectedHash === diff.actualHash ? through : cursor,
  };
}

export function retryDeadline(now: number, retryAfter?: string) {
  const value = retryAfter?.trim() ?? "";
  const deadline = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : value.endsWith(" GMT")
      ? Date.parse(value)
      : now;
  return Math.min(
    253402300800000,
    Math.max(now, Number.isNaN(deadline) ? now : deadline),
  );
}
