import { receive, send, reconcile } from "./exchange.js";

type Capture = { manifest: string; files: Map<string, Buffer> };
type Cycle = {
  id: string;
  direction: string;
  initial: Capture;
  update: Capture;
  events: {
    action: string;
    requestId: string;
    at: number;
    pp: Capture | null;
    partner: Capture | null;
  }[];
};
export type Protocol = {
  profile: "A" | "B";
  provider: string;
  protocol: string;
  api: string;
  adapter: string;
  limits: string;
  environment: string;
  specification: string;
  scope: string;
  sandboxApproved: boolean;
  confirmed: boolean;
  cycles: Cycle[];
};
const actions = ["import", "update", "retry", "late", "export", "delete"];
const identifier = (s: string) =>
  typeof s === "string" && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(s);
function cycleMatches(profile: Protocol["profile"], cycle: Cycle) {
  const parse = (c: Capture) => receive(profile, "pp", c.manifest, c.files);
  const initial = parse(cycle.initial);
  const update = parse(cycle.update);
  if (
    initial.title !== update.title ||
    !reconcile(initial, update).differences.length ||
    cycle.events.length !== actions.length
  )
    return false;
  for (const [i, event] of cycle.events.entries()) {
    if (
      event.action !== actions[i] ||
      event.requestId !== cycle.id + [1, 2, 2, 1, 3, 4][i] ||
      !Number.isSafeInteger(event.at) ||
      event.at < 0 ||
      (i > 0 && event.at < cycle.events[i - 1].at)
    )
      return false;
    if (event.action === "delete")
      return event.pp === null && event.partner === null;
    const expected = i === 0 ? initial : update;
    for (const side of [event.pp, event.partner]) {
      if (!side) return false;
      const actual = parse(side);
      if (
        actual.title !== expected.title ||
        reconcile(expected, actual).differences.length
      )
        return false;
      if (event.action === "export") send(profile, actual, side.files);
    }
  }
  return false;
}

// Only checks normalized captures from a trusted collector, never makes a network request.
export function verifyPartners(records: Protocol[]) {
  try {
    if (
      records.length !== 2 ||
      records[0].profile !== "A" ||
      records[1].profile !== "B" ||
      records[0].provider === records[1].provider ||
      records[0].protocol === records[1].protocol
    )
      return "NO-GO";
    const ids = new Set<string>();
    for (const p of records) {
      if (
        !identifier(p.provider) ||
        !identifier(p.protocol) ||
        p.confirmed !== true ||
        p.sandboxApproved !== true ||
        ![
          p.specification,
          p.scope,
          p.api,
          p.adapter,
          p.environment,
          p.limits,
        ].every((v) => typeof v === "string" && v.trim().length > 0) ||
        p.cycles.length !== 2
      )
        return "NO-GO";
      for (const [i, cycle] of p.cycles.entries()) {
        if (
          cycle.direction !== ["in", "out"][i] ||
          !identifier(cycle.id) ||
          ids.has(cycle.id) ||
          !cycleMatches(p.profile, cycle)
        )
          return "NO-GO";
        ids.add(cycle.id);
      }
    }
    return "REVIEW_ONLY";
  } catch {
    return "NO-GO";
  }
}
