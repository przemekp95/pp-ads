import test from "node:test";
import assert from "node:assert/strict";
import { release } from "./r67-release.mjs";

function setup() {
  let time = 0;
  const rows = [];
  const gate = release(
    (row) => rows.push(row),
    () => time,
  );
  return {
    gate,
    rows,
    advance: (ms) => {
      time += ms;
    },
  };
}
test("routing is sticky, stepwise and frozen until both time and a break pass", () => {
  const { gate, advance } = setup();
  assert.throws(() => gate.advance(10, true));
  gate.advance(1, false);
  const a = gate.route("viewer");
  assert.equal(gate.route("viewer"), a);
  advance(1799999);
  assert.throws(() => gate.advance(10, { startMs: 0, endMs: 10000 }));
  advance(1);
  assert.throws(() => gate.advance(10, false));
  assert.throws(() => gate.advance(10, true));
  assert.throws(() => gate.advance(10, { startMs: 0, endMs: 1800001 }));
  gate.advance(10, { startMs: 0, endMs: 10000 });
  assert.throws(() => gate.advance(50, true));
});
test("missed P1 escalates once and cannot become an on-time acknowledgement", () => {
  const { gate, advance, rows } = setup();
  gate.incident("trace");
  advance(300001);
  gate.tick();
  gate.tick();
  assert.equal(rows.filter((row) => row.kind === "escalate").length, 1);
  assert.equal(gate.acknowledge(), false);
  assert.throws(() => gate.advance(1, true));
});
test("rollback keeps traffic blocked through failed schedule restore and verified recovery", async () => {
  const { gate, advance } = setup();
  gate.advance(1, false);
  gate.incident("trace");
  advance(300000);
  assert.equal(gate.acknowledge(), true);
  assert.throws(() => gate.route("a"));
  await assert.rejects(
    gate.rollback(async () => {
      throw Error("stale revision");
    }),
  );
  assert.throws(() => gate.route("a"));
  await gate.rollback(async () => true);
  assert.equal(gate.route("a"), "stable");
  assert.throws(() => gate.order());
  assert.throws(() => gate.advance(1, true));
});
test("an offline recovery from the former route cannot clear a routed incident", async () => {
  const { routedSource } = await import("./r67-release.mjs");
  const frames = Array(2).fill({ picture: "vod", sound: true });
  const route = { path: "stable/2.ts", frames };
  const event = { track: "r1a", index: 2, kind: "vod", source: "A" };
  assert.equal(routedSource(route, event), "A");
  assert.throws(() =>
    routedSource(route, { ...event, track: "r2b", index: 3, kind: "live" }),
  );
  assert.throws(() => routedSource(route, { ...event, index: 3 }));
  assert.throws(() =>
    routedSource(
      { ...route, frames: Array(2).fill({ picture: "A", sound: true }) },
      event,
    ),
  );
  assert.throws(() => routedSource({ ...route, frames: [] }, event));
});
