import { test } from "node:test";
import assert from "node:assert/strict";
import { approve, epg, change, readSchedule } from "./schedule.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const items = [
  { asset: "orbita1", seconds: 30 },
  { asset: "studio", seconds: 30 },
  { asset: "orbita3", seconds: 30 },
];
const draft = { startMs: Date.parse("2026-03-29T00:00Z"), items };
for (const [date, offsets] of [
  ["2026-03-29", ["01", "03"]],
  ["2026-10-25", ["02", "02"]],
])
  test(date, () => {
    const input = { ...draft, startMs: Date.parse(date + "T00:00Z") };
    const plan = approve(input),
      week = epg(input);
    assert.equal(plan.slots.length, 2880);
    assert.equal(week.slots.length, 20160);
    assert.deepEqual(plan.slots, week.slots.slice(0, 2880));
    assert.equal(new Set(week.slots.map((s) => s.id)).size, 20160);
    assert.deepEqual(
      [0, 120].map((i) => week.slots[i].local.slice(11, 13)),
      offsets,
    );
    assert.notEqual(week.slots[0].local, week.slots[120].local);
    week.slots.forEach((s, i) =>
      assert.equal(s.startMs, input.startMs + i * 30000),
    );
  });
test("invalid overrides preserve snapshot; extensions shift future events with stable IDs", (t) => {
  const dir = mkdtempSync(tmpdir() + "/schedule-");
  t.after(() => rmSync(dir, { recursive: true }));
  const save = (data) =>
    change(dir, { reason: "test", ...data }, draft.startMs);
  const initial = save({ draft, revision: null });
  assert.throws(() => save({ draft, revision: null }), /revision/);
  for (const patch of [
    { offset: 1 },
    { offset: -1 },
    { seconds: 28 },
    { startMs: 0 },
    { asset: "expired" },
    { asset: "constructor" },
  ]) {
    assert.throws(() =>
      save({
        draft: { ...draft, items: [{ ...items[0], ...patch }] },
        revision: initial.revision,
      }),
    );
  }
  assert.deepEqual(readSchedule(dir).draft, draft);
  const before = approve(draft).slots;
  const state = save({
    revision: initial.revision,
    id: before[1].id,
    seconds: 10,
  });
  const after = epg(state.draft).slots;
  assert.equal(after[2].id, before[2].id);
  assert.equal(after[2].startMs, before[2].startMs + 10000);
  assert.equal(after[1].endMs, after[2].startMs);
  assert.equal(readSchedule(dir).audit.length, 2);
});
test("retain prior extension past the frozen day", () => {
  const first = approve(draft).slots;
  const extended = {
    ...draft,
    extensions: { [first[2878].id]: 10, [first[1].id]: 90 },
  };
  const daily = approve(extended);
  assert.ok(daily.slots.length < 2879);
  const week = epg(extended);
  assert.equal(week.slots[2878].endMs, first[2878].endMs + 100000);
});
