import { createHash } from "node:crypto";

// Local release drill only. No path to resume sales or redeploy a faulty release.
export function release(record, clock = Date.now) {
  const stages = [0, 1, 10, 50, 100];
  let step = 0,
    since = clock(),
    p1,
    ack = false,
    escalated = false,
    restoring = false,
    rolledBack = false;
  function tick() {
    if (p1 && !ack && !escalated && clock() - p1.at >= 300000) {
      record({ kind: "escalate", at: clock(), trace: p1.trace });
      escalated = true;
    }
  }
  return {
    tick,
    advance(weight, completedBreak) {
      const at = clock();
      const { startMs, endMs } = completedBreak ?? {};
      if (
        p1 ||
        !Number.isInteger(weight) ||
        weight !== stages[step + 1] ||
        (step &&
          (!(at - since >= 1800000) ||
            !Number.isSafeInteger(startMs) ||
            !Number.isSafeInteger(endMs) ||
            startMs < since ||
            endMs <= startMs ||
            endMs > at))
      )
        throw Error("stage blocked");
      record({
        kind: "route",
        at,
        weight,
        ...(step ? { startMs, endMs } : {}),
      });
      since = at;
      step++;
    },
    route(viewer) {
      if (p1 && !rolledBack) throw Error("publication suspended");
      const bucket =
        createHash("sha256").update(viewer).digest().readUInt32BE() % 100;
      return bucket < stages[step] ? "candidate" : "stable";
    },
    order() {
      if (p1) throw Error("orders suspended");
    },
    incident(trace) {
      if (!trace || p1) throw Error("unexpected incident");
      p1 = { at: clock(), trace };
      record({ kind: "P1", ...p1 });
    },
    acknowledge() {
      if (!p1 || ack) throw Error("unexpected acknowledgement");
      const elapsed = clock() - p1.at;
      if (elapsed > 300000) tick();
      const timely = elapsed >= 0 && elapsed <= 300000;
      record({ kind: "ack", at: clock(), trace: p1.trace, elapsed, timely });
      ack = true;
      return timely;
    },
    async rollback(restore) {
      if (!p1 || restoring || rolledBack) throw Error("rollback blocked");
      restoring = true;
      try {
        if ((await restore()) !== true) throw Error("rollback unverified");
        record({ kind: "rollback", at: clock(), trace: p1.trace, weight: 0 });
        step = 0;
        rolledBack = true;
      } finally {
        restoring = false;
      }
    },
  };
}

// VOD has its own picture and tone. Derive the selected input from the
// matching playout event only after verifying the delivered segment.
export function routedSource({ path, frames }, event) {
  const prefix =
    event.track === "r1a"
      ? "stable"
      : event.track === "r2b"
        ? "candidate"
        : null;
  const picture =
    event.kind === "vod" && event.source !== "slate" ? "vod" : event.source;
  if (
    !prefix ||
    path !== prefix + "/" + event.index + ".ts" ||
    event.kind !== (prefix === "stable" ? "vod" : "live") ||
    !["A", "B", "slate"].includes(event.source) ||
    frames.length !== 2 ||
    !frames.every(
      (sample) => sample.picture === picture && sample.sound === true,
    )
  )
    throw Error("unverified routed sample");
  return event.source;
}
