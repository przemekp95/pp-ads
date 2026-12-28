import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { watchDays, auditDay } from "../apps/api/ads/daily-batch.js";

test("restart replays failed days in order across the 25 hour weekend, without repeating completed days", async () => {
  let cursor = "2026-10-24";
  const days: string[] = [];
  const checkpoint = {
    async start() {
      return cursor;
    },
    async advance(day: string, next: string) {
      assert.equal(day, cursor);
      cursor = next;
    },
  };
  async function watch(fail = false) {
    const stop = new AbortController();
    await watchDays(
      stop.signal,
      async (day) => {
        days.push(day);
        if (day === "2026-10-25" && fail) throw Error("broken stream");
      },
      () => Date.parse("2026-10-26T23:15Z"),
      async () => stop.abort(),
      checkpoint,
    );
  }
  await assert.rejects(watch(true), /broken stream/);
  assert.equal(cursor, "2026-10-25");
  await watch();
  await watch();
  assert.deepEqual(days, [
    "2026-10-24",
    "2026-10-25",
    "2026-10-25",
    "2026-10-26",
  ]);
  assert.equal(cursor, "2026-10-27");
});

test("a sleeping operator fills missed calendar days after a clock jump", async () => {
  const stop = new AbortController();
  let tick = 0;
  const days: string[] = [];
  await watchDays(
    stop.signal,
    async (day) => {
      days.push(day);
    },
    () => Date.parse(tick === 0 ? "2026-03-28T12:00Z" : "2026-03-30T22:01Z"),
    async () => {
      if (++tick === 2) stop.abort();
    },
  );
  assert.deepEqual(days, [
    "2026-03-27",
    "2026-03-28",
    "2026-03-29",
    "2026-03-30",
  ]);
});

test("broken sink stops progress, unresolved campaigns do not suppress later reports", async () => {
  process.env.REPORT_SIGNING_KEY = "a".repeat(64);
  for (const fail of [true, false]) {
    let closed = false,
      rolled = false,
      read = false,
      cursor = "2026-03-29";
    const emitted: boolean[] = [];
    const c = {
      async execute(sql: string, bind: { campaign: string; dayKey: string }) {
        if (sql.startsWith("set transaction")) {
          read = false;
          return {};
        }
        if (sql.startsWith("select id"))
          return {
            resultSet: {
              async getRows() {
                if (read) return [];
                read = true;
                return [["campaign"], ["later"]];
              },
              async close() {
                closed = true;
              },
            },
          };
        return {
          rows: [
            {
              playback: "unknown",
              fills: 0,
              holds: 0,
              charges: 0,
              frames: 0,
              starts: 0,
              q1: 0,
              q2: 0,
              q3: 0,
              clicks: 0,
              completions: 0,
              errors: 0,
              reviews: 0,
              expected: 0,
              debit: 0,
              unresolved: 0,
              discrepancies: Number(
                bind.campaign === "campaign" && bind.dayKey === "2026-03-29",
              ),
              daily: 0,
              balance: 0,
            },
          ],
        };
      },
      async rollback() {
        rolled = true;
      },
    } as unknown as import("oracledb").Connection;
    const stop = new AbortController();
    const task = watchDays(
      stop.signal,
      (day) =>
        auditDay(c, day, async (report) => {
          emitted.push(report.reconciled);
          if (fail) throw Error("output failure");
        }),
      () => Date.parse("2026-03-31T12:00Z"),
      async () => stop.abort(),
      {
        async start() {
          return cursor;
        },
        async advance(day, next) {
          assert.equal(day, cursor);
          cursor = next;
        },
      },
    );
    if (fail) await assert.rejects(task, /output failure/);
    else await task;
    assert.deepEqual(emitted, fail ? [false] : [false, true, true, true]);
    assert.equal(cursor, fail ? "2026-03-29" : "2026-03-31");
    assert.ok(closed && rolled);
  }
});

test("finance CLI invalid secrets are rejected before database access without echo", () => {
  const marker = "synthetic-invalid-secret";
  for (const [action, field] of [
    ["batch", "REPORT_SIGNING_KEY"],
    ["watch", "REPORT_SIGNING_KEY"],
    ["reverse", "FINANCE_APPROVAL_KEY"],
    ["init", "PP_DB_CONNECT"],
  ]) {
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import db from "oracledb"; db.getConnection=async()=>{console.log("unexpected connection");return {close:async()=>{}}};await import("./scripts/finance.mjs");`,
      ],
      {
        env: {
          PP_PROFILE: "local",
          PP_DB_CONNECT: "127.0.0.1:1521/FREEPDB1",
          REPORT_SIGNING_KEY: "a".repeat(64),
          FINANCE_APPROVAL_KEY: "b".repeat(64),
          [field]: marker,
        },
        input: JSON.stringify({ action }),
        encoding: "utf8",
      },
    );
    assert.equal(run.status, 1);
    assert.ok(!run.stderr.includes(marker));
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /Invalid finance/);
  }
});
