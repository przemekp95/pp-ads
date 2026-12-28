import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approve,
  epg,
  change,
  readSchedule,
  scheduleRoute,
} from "./schedule.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("restore republishes an approved cycle with fresh CAS and intact audit", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/schedule-");
  t.after(() => rmSync(dir, { recursive: true }));
  const save = (data) =>
    change(dir, { reason: "test", ...data }, draft.startMs);
  const a = save({ revision: null, draft });
  const b = save({
    revision: a.revision,
    draft: { ...draft, items: items.slice(1) },
  });
  const c = save({
    revision: b.revision,
    id: approve(b.draft).slots[0].id,
    seconds: 10,
  });
  const d = save({ revision: c.revision, draft });
  const request = {
    revision: d.revision,
    restoreRevision: b.revision,
    reason: "recovery",
  };
  const post = async (data, running = false) => {
    const req = {
      url: "/schedule/state",
      method: "POST",
      headers: { "content-type": "application/json" },
      setEncoding() {},
      async *[Symbol.asyncIterator]() {
        yield JSON.stringify(data);
      },
    };
    const res = { statusCode: 200, setHeader() {}, end() {} };
    await scheduleRoute(req, res, dir, () => running);
    return res.statusCode;
  };
  assert.equal(await post(request, true), 409);
  for (const patch of [
    { restoreRevision: c.revision },
    { restoreRevision: d.revision },
    { restoreRevision: "unknown" },
    { draft },
    { seconds: 10 },
    { reason: "" },
  ])
    assert.equal(await post({ ...request, ...patch }), 422);
  assert.deepEqual(readSchedule(dir), d);
  assert.equal(await post(request), 200);
  const restored = readSchedule(dir);
  assert.deepEqual(restored.audit.slice(0, -1), d.audit);
  const event = restored.audit.at(-1);
  assert.equal(event.previous, d.revision);
  assert.equal(event.restoreRevision, b.revision);
  assert.equal(event.reason, request.reason);
  assert.equal(event.revision, restored.revision);
  assert.ok(!d.audit.some((row) => row.revision === restored.revision));
  assert.equal(approve(restored.draft).revision, restored.revision);
  assert.deepEqual(epg(restored.draft).slots, epg(b.draft).slots);
  assert.equal(await post(request), 409);
  assert.deepEqual(readSchedule(dir), restored);
});

test("restore rejects internal short cycles and altered audit drafts", (t) => {
  const dir = mkdtempSync(tmpdir() + "/schedule-");
  t.after(() => rmSync(dir, { recursive: true }));
  const save = (data) =>
    change(dir, { reason: "test", ...data }, draft.startMs);
  const a = save({
    revision: null,
    draft: {
      ...draft,
      items: [
        { asset: "short", seconds: 2 },
        { asset: "studio", seconds: 3600 },
      ],
    },
  });
  const b = save({ revision: a.revision, draft });
  const c = save({ revision: b.revision, draft });
  assert.throws(
    () => save({ revision: c.revision, restoreRevision: a.revision }),
    /pilot-duration/,
  );
  const altered = readSchedule(dir);
  altered.audit[1].draft.items[1].seconds = 60;
  writeFileSync(dir + "/schedule.json", JSON.stringify(altered));
  assert.throws(
    () => save({ revision: c.revision, restoreRevision: b.revision }),
    /restore/,
  );
  assert.deepEqual(readSchedule(dir), altered);
});
