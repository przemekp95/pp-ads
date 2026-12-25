import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { scheduleRollups } from "../scripts/rollup-schedule.js";

test("retry failed refreshes, recompute late UTC events across midnight and stop", async () => {
  const stop = new AbortController();
  const events: (string | number)[] = [];
  let time = Date.parse("2026-12-31T23:59:50Z");
  await scheduleRollups({
    signal: stop.signal,
    now: () => time,
    refresh: async (day: string) => {
      events.push(day);
      if (events.length === 1) throw Error("database details");
    },
    onFailure: (day: string) => events.push(`failed ${day}`),
    wait: async (ms: number) => {
      events.push(ms);
      time += ms;
      if (events.length >= 7) stop.abort();
    },
  });
  assert.deepEqual(events, [
    "2026-12-31",
    "failed 2026-12-31",
    "2026-12-30",
    30000,
    "2027-01-01",
    "2026-12-31",
    300000,
  ]);
});

test("CLI rejects ambiguous watch and day arguments before database access", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/rollups.mjs", "demo", "--watch", "2026-01-01"],
    { encoding: "utf8", env: { PP_DB_CONNECT: "invalid" } },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /YYYY-MM-DD or --watch/);
});
