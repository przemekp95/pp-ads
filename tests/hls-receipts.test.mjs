import test from "node:test";
import assert from "node:assert/strict";
import { checkReceipts } from "./hls-receipts.mjs";
const slot = (position) => ({
  position,
  signed: {
    signature: "private",
    context: {
      evidence: "ssai",
      placement: position + "-roll",
      occurrence: position,
    },
  },
});
const slots = ["pre", "mid", "post"].map(slot);
const ack = (i, status = 201, duplicate = false) => ({
  signed: {
    ...slots[i].signed,
    event: {
      id: "00000000-0000-4000-8000-00000000000" + i,
      type: "first-frame",
      source: "player",
      mode: "ssai",
      automated: true,
      frames: 1 + i * 48,
      mediaMs: 42,
      atMs: 1770000000000 + i * 5000,
    },
  },
  status,
  body: { state: "spent", reconciled: true, duplicate },
});
const rest = [ack(1), ack(2)];
test("three breaks, four attempts after one lost acknowledgement", () => {
  for (const status of [0, 503])
    for (const duplicate of [true, false]) {
      assert.equal(
        checkReceipts(slots, [ack(0, status), ack(0, 201, duplicate), ...rest])
          .length,
        3,
      );
    }
  assert.equal(checkReceipts(slots, [ack(0), ...rest]).length, 3);
  assert.deepEqual(checkReceipts([], []), []);
});
test("reject extra success, wrong occurrence, incomplete, unconfirmed or unsafe retry", () => {
  for (const attempts of [
    [ack(0), ack(0, 201, true), ...rest],
    [ack(0, 201, true), ...rest],
    [ack(0, 400), ack(0), ...rest],
    [ack(0, 503), ack(0, 503), ack(0), ...rest],
    [ack(0, 503), ...rest],
    [ack(0), ack(2)],
    [ack(0), ack(2), ack(1)],
    [
      ack(0),
      {
        ...ack(1),
        body: { state: "spent", duplicate: false, reconciled: false },
      },
      ack(2),
    ],
    [
      ack(0, 503),
      { ...ack(0), signed: { ...ack(0).signed, signature: "other" } },
      ...rest,
    ],
  ])
    assert.throws(() => checkReceipts(slots, attempts));
});

test("only the original synthetic SSAI first-frame event may be retried", () => {
  for (const patch of [
    { id: ack(1).signed.event.id },
    { id: "bad" },
    { type: "segment" },
    { source: "server" },
    { mode: "csai" },
    { automated: false },
    { frames: 0 },
    { frames: 1.5 },
    { mediaMs: 1001 },
    { atMs: 0 },
    { extra: true },
  ]) {
    const a = ack(0);
    Object.assign(a.signed.event, patch);
    assert.throws(() => checkReceipts(slots, [a, ...rest]));
  }
  const missing = ack(0);
  delete missing.signed.event;
  assert.throws(() => checkReceipts(slots, [missing, ...rest]));
  for (const patch of [
    { id: ack(2).signed.event.id.replace(/2$/, "9") },
    { mediaMs: 43 },
    { frames: 2 },
    { atMs: 1770000000001 },
  ]) {
    const retry = ack(0, 201, true);
    Object.assign(retry.signed.event, patch);
    assert.throws(() => checkReceipts(slots, [ack(0, 503), retry, ...rest]));
  }
});

test("ABR may refetch a segment but never hide a missing frame interval or HTTP failure", async () => {
  const { checkTimeline } = await import("./hls-receipts.mjs");
  const frames = [0, 1, 2, 3, 4, 5];
  const statuses = frames.map(() => 200);
  assert.equal(checkTimeline(6, frames, [...statuses, 200]), 6);
  assert.throws(() => checkTimeline(6, [0, 1, 2, 2, 4, 5], statuses));
  assert.throws(() => checkTimeline(6, frames.slice(1), statuses));
  assert.throws(() => checkTimeline(6, frames, [...statuses, 404]));
  assert.throws(() => checkTimeline(6, frames, statuses.slice(1)));
});
