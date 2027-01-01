import assert from "node:assert/strict";
import test from "node:test";
import { createLedger } from "./live-ads.mjs";

const marker = { id: "out:1", startMs: 2000, endMs: 8000 };
const decision = { id: "d-1", durationMs: 4000 };

test("a whole ad and slate replace exactly the signaled time", () => {
  const segments = createLedger().fillBreak(marker, decision);
  assert.deepEqual(segments, [
    { kind: "ad", id: "d-1", startMs: 2000, endMs: 4000 },
    { kind: "ad", id: "d-1", startMs: 4000, endMs: 6000 },
    { kind: "slate", id: "out:1", startMs: 6000, endMs: 8000 },
  ]);
  assert.equal(
    createLedger()
      .fillBreak(marker, { ...decision, durationMs: 6000 })
      .filter((s) => s.kind === "ad").length,
    3,
  );
});
test("no fill, invalid and overlong creatives never play even a prefix", () => {
  for (const bad of [
    null,
    undefined,
    {},
    false,
    { ...decision, id: "" },
    { ...decision, id: "/private" },
    ...[0, 1, -2000, 3000, 8000, Infinity, NaN, "4000"].map((durationMs) => ({
      ...decision,
      durationMs,
    })),
  ]) {
    const segments = createLedger().fillBreak(marker, bad);
    assert.equal(segments.length, 3);
    assert.ok(segments.every((s) => s.kind === "slate" && s.id === marker.id));
  }
});
test("invalid markers cannot allocate unbounded or fractional breaks", () => {
  assert.throws(() => createLedger().fillBreak({}, decision));
  for (const bad of [
    null,
    { id: "" },
    { startMs: 1 },
    { startMs: -2000 },
    { endMs: 2000 },
    { endMs: 124000 },
    { endMs: 8001 },
    { endMs: Infinity },
  ])
    assert.throws(() =>
      createLedger().fillBreak(
        bad === null ? null : { ...marker, ...bad },
        decision,
      ),
    );
  assert.equal(
    createLedger().fillBreak({ ...marker, endMs: 122000 }, null).length,
    60,
  );
});
test("one simulated debit per occurrence after an ad frame, none for slate", () => {
  const ledger = createLedger();
  const original = ledger.fillBreak(marker, decision);
  const [first, , slate] = original;
  assert.deepEqual(ledger.entries(), []);
  assert.equal(ledger.frame(marker, slate), null);
  assert.equal(ledger.frame(marker, { kind: "program" }), null);
  assert.equal(ledger.frame(marker, { ...slate, kind: "ad" }), null);
  assert.equal(ledger.frame({ ...marker, id: "other" }, first), null);
  const entry = ledger.frame(marker, first);
  assert.equal(entry.markerId, marker.id);
  assert.equal(entry.decisionId, decision.id);
  assert.equal(entry.units, 1);
  const replay = ledger.fillBreak(marker, { ...decision, id: "changed" });
  assert.equal(replay, original);
  for (const segment of replay)
    assert.equal(ledger.frame(marker, segment), null);
  const next = { id: "out:2", startMs: 10000, endMs: 16000 };
  const another = ledger.frame(next, ledger.fillBreak(next, decision)[0]);
  assert.notEqual(another.entryId, entry.entryId);
  assert.deepEqual(ledger.entries(), [entry, another]);
});
test("an identical break selected by another session cannot confirm a frame", () => {
  const a = createLedger(),
    b = createLedger();
  const [first] = a.fillBreak(marker, decision);
  assert.equal(b.frame(marker, first), null);
  const [own] = b.fillBreak(marker, decision);
  assert.equal(b.frame(marker, first), null);
  assert.deepEqual(b.entries(), []);
  assert.equal(b.frame(marker, own).decisionId, decision.id);
});
test("the first selection is immutable before any frame, including no-fill", () => {
  for (const initial of [decision, null]) {
    const session = createLedger();
    const original = session.fillBreak(marker, initial);
    const changed = session.fillBreak(
      { ...marker },
      { ...decision, id: "replacement" },
    );
    assert.equal(changed, original);
    assert.ok(Object.isFrozen(changed) && Object.isFrozen(changed[0]));
    assert.throws(
      () => session.fillBreak({ ...marker, endMs: 10000 }, decision),
      RangeError,
    );
    assert.equal(session.frame(marker, changed[0])?.decisionId, initial?.id);
    assert.equal(session.entries().length, initial ? 1 : 0);
  }
});
