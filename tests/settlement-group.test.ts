import { test } from "node:test";
import assert from "node:assert/strict";
import { groupConfirm } from "../apps/api/ads/settlement-group.js";
import type db from "oracledb";
function mock(fail = false) {
  const calls: string[] = [];
  const c = {
    execute: async (_: string, b: { occ: string }) => {
      calls.push(b.occ);
      if (b.occ === "bad") throw Error("invalid");
      return { outBinds: { stamp: 1, expires: 10, state: "held", applied: 1 } };
    },
    commit: async () => {
      calls.push("commit");
      if (fail) throw Error("uncertain");
    },
    rollback: async () => {
      calls.push("rollback");
    },
  } as unknown as db.Connection;
  return {
    calls,
    c,
    run: async <T>(fn: (c: db.Connection) => Promise<T>) => fn(c),
  };
}
test("one durable commit per campaign group", async () => {
  const a = mock(),
    b = mock(),
    other = mock();
  assert.deepEqual(
    await Promise.all([
      groupConfirm(a.run, "A", "x"),
      groupConfirm(b.run, "A", "y"),
      groupConfirm(other.run, "B", "z"),
    ]),
    [false, false, false],
  );
  assert.deepEqual(a.calls, ["x", "y", "commit"]);
  assert.deepEqual(b.calls, []);
  assert.deepEqual(other.calls, ["z", "commit"]);
});
test("commit failure rejects every member without replay", async () => {
  const a = mock(true),
    b = mock();
  const r = await Promise.allSettled([
    groupConfirm(a.run, "A", "x"),
    groupConfirm(b.run, "A", "y"),
  ]);
  assert.deepEqual(
    r.map((x) => x.status),
    ["rejected", "rejected"],
  );
  assert.deepEqual(a.calls, ["x", "y", "commit"]);
  assert.deepEqual(b.calls, []);
});
test("failed statement rolls back group before isolating errors", async () => {
  const a = mock(),
    b = mock();
  const r = await Promise.allSettled([
    groupConfirm(a.run, "A", "x"),
    groupConfirm(b.run, "A", "bad"),
  ]);
  assert.deepEqual(
    r.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  assert.deepEqual(a.calls, ["x", "bad", "rollback", "x", "commit"]);
});
test("group caps at eight and does not check out while collecting", async () => {
  const db = mock();
  const tasks = Array.from({ length: 9 }, (_, i) =>
    groupConfirm(db.run, "C", String(i)),
  );
  assert.deepEqual(db.calls, []);
  await Promise.all(tasks);
  assert.deepEqual(db.calls, [
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "commit",
    "8",
    "commit",
  ]);
});
test("duplicate concurrent occurrence shares transaction and returns duplicate", async () => {
  let held = true;
  const c = {
    execute: async () => {
      const state = held ? "held" : "spent";
      held = false;
      return {
        outBinds: {
          stamp: 1,
          expires: 10,
          state,
          applied: state === "held" ? 1 : 0,
        },
      };
    },
    commit: async () => {},
  } as unknown as db.Connection;
  const run = async <T>(fn: (c: db.Connection) => Promise<T>) => fn(c);
  assert.deepEqual(
    await Promise.all([
      groupConfirm(run, "D", "same"),
      groupConfirm(run, "D", "same"),
    ]),
    [false, true],
  );
});
test("failed rollback never triggers separate writes", async () => {
  const leader = mock(),
    follower = mock();
  leader.c.rollback = async () => {
    throw Error("rollback failed");
  };
  const r = await Promise.allSettled([
    groupConfirm(leader.run, "E", "x"),
    groupConfirm(follower.run, "E", "bad"),
  ]);
  assert.deepEqual(
    r.map((x) => x.status),
    ["rejected", "rejected"],
  );
  assert.deepEqual(leader.calls, ["x", "bad"]);
  assert.deepEqual(follower.calls, []);
});
