import {
  decideDelivery,
  hourly,
  nightly,
  replayDelivery,
} from "../apps/api/media/delivery.js";

export function simulate(source: "A" | "B") {
  const changes = Array.from({ length: 10000 }, (_, i) => ({
    seq: i + 1,
    eventId: String(i + 1),
    resource: String(i % 5000),
    version: i < 5000 ? 1 : 2,
    deleted: i === 5001,
  }));
  const expected = new Map<string, number>(),
    actual = new Map<string, number>();
  const versions = new Map<string, number>();
  const seen = new Set<string>();
  const effects: string[] = [];
  const faults = {
    lostAck: 0,
    duplicate: 0,
    reordered: 0,
    partialBatch: 0,
    rateLimit: 0,
    serverError: 0,
    schema: 0,
  };
  for (const event of changes) {
    if (event.deleted) expected.delete(event.resource);
    else expected.set(event.resource, event.version);
  }
  type Event = (typeof changes)[number];
  function receive(event: Event) {
    const key = `${source}:${event.eventId}`;
    if (seen.has(key)) return;
    seen.add(key);
    effects.push(key);
    if ((versions.get(event.resource) ?? 0) >= event.version) return;
    versions.set(event.resource, event.version);
    if (event.deleted) actual.delete(event.resource);
    else actual.set(event.resource, event.version);
  }

  let now = 0,
    quarantined = 0;
  const dead: { event: Event; attempt: number }[] = [];
  function send(event: Event, repaired = false) {
    for (let attempt = 1; attempt <= 8; attempt++) {
      let result: number | "timeout" | "schema" = 204;
      const payload =
        !repaired && event.seq === 4 ? { ...event, version: 0 } : event;
      if (payload.version < 1) {
        faults.schema++;
        result = "schema";
      } else if (!repaired && [5001, 5002, 5003].includes(event.seq)) {
        faults.serverError++;
        result = 503;
      } else if (attempt === 1 && event.seq % 101 === 0) {
        faults.rateLimit++;
        result = 429;
      } else {
        receive(event);
        if (attempt === 1 && event.seq % 113 === 0) {
          faults.lostAck++;
          result = "timeout";
        }
      }
      const decision = decideDelivery(attempt, result, now, "2", () => 0.25);
      if (decision.state === "quarantine") {
        quarantined++;
        return;
      }
      if (decision.state === "dlq") {
        dead.push({ event, attempt });
        return;
      }
      if (decision.nextAt === null) return;
      now = decision.nextAt;
    }
  }
  // Lose both versions for resource 2 in the first partial batch.
  const first = changes.slice(0, 100);
  const partial = first.filter((event) => event.seq !== 3);
  faults.partialBatch++;
  for (const event of partial) send(event);
  // Deliver v2 before v1 for resource 100.
  send(changes[5100]);
  faults.reordered++;
  for (const event of changes.slice(100)) {
    if (event.seq !== 5101) send(event);
    if (event.seq % 97 === 0) {
      faults.duplicate++;
      send(event);
    }
  }
  const compare = () => ({
    hourly: hourly(0, changes.length, changes, actual),
    nightly: nightly(expected, actual),
  });
  const before = compare();
  const replays = dead.map(({ event, attempt }) => {
    const row = replayDelivery(
      { source, eventId: event.eventId, state: "dlq", attempt },
      "simulator-operator",
      "service restored",
      now,
    );
    send(event, true);
    return row.audit;
  });
  // Recover missing batch member and corrected schema after explicit repair.
  for (const event of first) if (!partial.includes(event)) send(event, true);
  send(changes[3], true);
  return {
    mode: "SIMULATOR",
    source,
    messages: changes.length,
    faults,
    quarantined,
    replays,
    before,
    after: compare(),
    effects: effects.length,
    duplicateEffects: effects.length - new Set(effects).size,
  };
}
