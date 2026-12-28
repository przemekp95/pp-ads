import test from "node:test";
import assert from "node:assert/strict";
import { matchEvents } from "./c3-u5-evidence.mjs";
const binding = {
  tenant: "alpha",
  orderId: "accepted",
  campaign: "campaign",
  transactionId: "payment",
  spot: "creative",
  version: 4,
};
const frames = [
  {
    occurrence: "slot",
    eventId: "frame",
    atMs: 10,
    mediaMs: 0,
    frames: 1,
    session: "session",
  },
];
const rows = [
  [
    "alpha",
    "campaign",
    4,
    "creative",
    "slot",
    "frame",
    10,
    0,
    1,
    "session",
    20000,
    "2026-03-04",
  ],
];
const history = ["open", "reserve", "charge", "close"].map((kind, i) => ({
  ...binding,
  step: i + 1,
  kind,
  occurrence: i === 1 || i === 2 ? "slot" : null,
  eventId: i === 2 ? "frame" : null,
  availableMicro: [100000000, 99980000, 99980000, 0][i],
  reservedMicro: i === 1 ? 20000 : 0,
  usedMicro: i >= 2 ? 20000 : 0,
  withdrawnMicro: i === 3 ? 99980000 : 0,
}));
test("join browser, Ads and C3 by identity and validate all four balances", () => {
  assert.deepEqual(
    [...matchEvents(binding, frames, rows, history)],
    [["2026-03-04", 20000]],
  );
  for (let i = 0; i < 11; i++) {
    const bad = structuredClone(rows);
    bad[0][i] = "other";
    assert.throws(() => matchEvents(binding, frames, bad, history));
  }
  for (const patch of [
    { orderId: "other" },
    { step: 8 },
    { eventId: "wrong" },
    { occurrence: "other" },
    { usedMicro: 0 },
    { withdrawnMicro: 1 },
    { transactionId: "other" },
  ]) {
    const bad = structuredClone(history);
    Object.assign(bad[2], patch);
    assert.throws(() => matchEvents(binding, frames, rows, bad));
  }
  assert.throws(() =>
    matchEvents(binding, frames, [...rows, ...rows], history),
  );
  assert.throws(() => matchEvents(binding, frames, rows, history.slice(1)));
});
test("closed campaign requires fresh no-fill decisions, zero holds, settlements and outbox reservations", async () => {
  const { checkDenials } = await import("./c3-u5-evidence.mjs");
  const row = ["id", "false", null, null, null];
  checkDenials(["id"], [row]);
  for (const i of [0, 1, 2, 3, 4]) {
    const bad = [...row];
    bad[i] = "unexpected";
    assert.throws(() => checkDenials(["id"], [bad]));
  }
  assert.throws(() => checkDenials(["id"], []));
  assert.throws(() => checkDenials(["id", "id"], [row, row]));
});
