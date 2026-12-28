import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

// A rendition switch can fetch another copy of the same two-second interval.
export function checkTimeline(expected, intervals, statuses) {
  assert.ok(statuses.length >= expected, "missing media responses");
  assert.ok(
    statuses.every((status) => status === 200),
    "unexpected media status",
  );
  assert.deepEqual(
    intervals,
    Array.from({ length: expected }, (_, i) => i),
  );
  return intervals.length;
}

function firstFrame(event) {
  assert.ok(
    event && Object.keys(event).length === 8,
    "missing or unexpected event fields",
  );
  assert.match(
    event.id,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  assert.equal(event.type, "first-frame");
  assert.equal(event.mode, "ssai");
  assert.equal(event.source, "player");
  assert.equal(event.automated, true);
  assert.ok(
    Number.isSafeInteger(event.frames) &&
      event.frames > 0 &&
      event.frames <= 9999999999,
  );
  assert.ok(
    Number.isSafeInteger(event.mediaMs) &&
      event.mediaMs >= 0 &&
      event.mediaMs <= 1000,
  );
  assert.ok(Number.isSafeInteger(event.atMs) && event.atMs > 0);
}

// Requests are ordered by dispatch, not by the completion of their responses.
export function checkReceipts(slots, attempts) {
  const groups = new Map();
  for (const a of attempts) {
    const id = a.signed.context.occurrence;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(a);
  }
  assert.equal(groups.size, slots.length, "unexpected number of occurrences");
  const ids = new Set();
  const ordered = [...groups.values()];
  return slots.map(({ position, signed }, i) => {
    const group = ordered[i];
    assert.ok(group && group.length <= 2, "retry budget exceeded");
    assert.equal(signed.context.placement, position + "-roll");
    assert.equal(signed.context.evidence, "ssai");
    const original = group[0].signed.event;
    firstFrame(original);
    assert.ok(!ids.has(original.id), "event ID reused across breaks");
    ids.add(original.id);
    for (const a of group) {
      const { event, ...ticket } = a.signed;
      assert.ok(isDeepStrictEqual(ticket, signed), "unexpected signed break");
      assert.ok(
        isDeepStrictEqual(event, original),
        "retry changed the first-frame event",
      );
    }
    if (group.length === 2)
      assert.ok(
        [0, 502, 503, 504].includes(group[0].status),
        "retry without a transient failure",
      );
    const last = group.at(-1);
    assert.equal(last.status, 201);
    assert.equal(last.body.state, "spent");
    assert.equal(last.body.reconciled, true);
    assert.equal(typeof last.body.duplicate, "boolean");
    if (group.length === 1) assert.equal(last.body.duplicate, false);
    return last.body;
  });
}
