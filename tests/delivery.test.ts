import test from "node:test";
import assert from "node:assert/strict";
import { decideDelivery, replayDelivery } from "../apps/api/media/delivery.js";

test("retry only transient failures, honour delay seconds and dates plus jitter", () => {
  for (const failure of ["timeout", 408, 429, 500, 599] as const) {
    assert.deepEqual(
      decideDelivery(1, failure, 1000, "3", () => 0.5),
      { state: "retry", nextAt: 4501 },
    );
    assert.equal(
      decideDelivery(7, failure, 1000, new Date(90000).toUTCString(), () => 0)
        .nextAt,
      90001,
    );
    assert.equal(decideDelivery(8, failure, 0).state, "dlq");
  }
  assert.equal(decideDelivery(2, 503, 0, "invalid", () => 0.5).nextAt, 1001);
  assert.equal(decideDelivery(1, "schema", 0).state, "quarantine");
  assert.equal(decideDelivery(1, 401, 0).state, "dlq");
  assert.equal(decideDelivery(8, 204, 0).state, "sent");
  assert.throws(() => decideDelivery(0, 200, 0));
});
test("manual replay preserves identity and records prior attempts", () => {
  const row = { source: "A", eventId: "1", state: "dlq", attempt: 8 };
  assert.deepEqual(replayDelivery(row, "op", "fixed", 10), {
    source: "A",
    eventId: "1",
    state: "retry",
    nextAt: 10,
    attempt: 0,
    audit: {
      actor: "op",
      reason: "fixed",
      at: 10,
      source: "A",
      eventId: "1",
      priorAttempts: 8,
    },
  });
  assert.throws(() => replayDelivery(row, " ", "fixed", 10));
  assert.throws(() => replayDelivery(row, "op", "", 10));
  assert.throws(() =>
    replayDelivery({ ...row, state: "sent" }, "op", "fixed", 10),
  );
});
import { hourly, nightly } from "../apps/api/media/delivery.js";
test("checkpoint waits for contiguous reconciled changes including deletes", () => {
  const changes = [
    { seq: 2, resource: "a", version: 2 },
    { seq: 3, resource: "b", version: 3, deleted: true },
  ];
  const target = new Map([
    ["a", 1],
    ["b", 2],
    ["c", 1],
  ]);
  assert.throws(() => hourly(1, 3, changes.slice(0, 1), target));
  assert.throws(() => hourly(1, 3, [changes[0], changes[0]], target));
  const diff = hourly(1, 3, changes, target);
  assert.equal(diff.cursor, 1);
  assert.deepEqual(diff.changed, ["a"]);
  assert.deepEqual(diff.deletions, ["b"]);
  assert.equal(
    hourly(
      1,
      3,
      changes,
      new Map([
        ["a", 2],
        ["c", 1],
      ]),
    ).cursor,
    3,
  );
  const full = nightly(
    new Map([
      ["a", 2],
      ["d", 1],
    ]),
    target,
  );
  assert.deepEqual(full.missing, ["d"]);
  assert.deepEqual(full.changed, ["a"]);
  assert.deepEqual(full.deletions, ["b", "c"]);
  assert.notEqual(full.expectedHash, full.actualHash);
});
import { simulate } from "./delivery-simulator.js";
for (const source of ["A", "B"] as const)
  test(`simulator ${source} converges after lost ACK, replay and partial batches`, () => {
    const r = simulate(source);
    assert.deepEqual(r, simulate(source));
    assert.equal(r.messages, 10000);
    assert.equal(r.effects, 10000);
    assert.equal(r.duplicateEffects, 0);
    assert.equal(r.before.hourly.cursor, 0);
    assert.ok(r.before.nightly.missing.length);
    assert.ok(r.before.nightly.deletions.length);
    assert.ok(r.before.nightly.changed.length);
    assert.equal(r.after.hourly.cursor, 10000);
    assert.equal(r.after.nightly.expectedHash, r.after.nightly.actualHash);
    assert.equal(r.replays.length, 3);
    for (const entry of r.replays) {
      assert.equal(entry.source, source);
      assert.equal(entry.priorAttempts, 8);
      assert.ok(entry.actor);
    }
    for (const count of Object.values(r.faults)) assert.ok(count > 0);
    assert.equal(r.quarantined, 1);
  });
