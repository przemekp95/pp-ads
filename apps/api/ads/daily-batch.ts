import { setTimeout as delay } from "node:timers/promises";
import type db from "oracledb";
import { businessDay } from "./reservations.js";
import { readDaily } from "./daily-audit.js";
import { rollupWindow } from "./rollups.js";

type Progress = {
  start(yesterday: string): Promise<string>;
  advance(day: string, next: string): Promise<void>;
};

function nextDay(day: string) {
  return new Date(rollupWindow(day).endMs).toISOString().slice(0, 10);
}

// Dedicated connection. The first checkpoint precedes even the first emission.
// Output is at least once. A competing watcher cannot skip the failed day.
export function dailyProgress(c: db.Connection, first?: string): Progress {
  return {
    async start(yesterday) {
      const saved = (
        await c.execute<[string]>(
          "select next_day_key from ad_audit_progress where tenant_id='pp-solutions'",
        )
      ).rows?.[0];
      if (saved) return saved[0];
      const day = first === undefined ? yesterday : first;
      rollupWindow(day);
      if (day > yesterday) throw Error("Expected completed initial day");
      await c.execute(
        "insert into ad_audit_progress(tenant_id,next_day_key) values('pp-solutions',:dayKey)",
        { dayKey: day },
        { autoCommit: true },
      );
      return day;
    },
    async advance(day, next) {
      if (next !== nextDay(day)) throw Error("Invalid progress jump");
      const result = await c.execute(
        "update ad_audit_progress set next_day_key=:following where tenant_id='pp-solutions' and next_day_key=:dayKey",
        { following: next, dayKey: day },
        { autoCommit: true },
      );
      if (result.rowsAffected !== 1)
        throw Error("Concurrent audit progress change");
    },
  };
}

export async function watchDays(
  signal: AbortSignal,
  run: (day: string) => Promise<void>,
  now: () => number | Promise<number> = Date.now,
  wait: () => Promise<void> = () => delay(60000, undefined, { signal }),
  progress?: Progress,
) {
  let day: string | undefined;
  while (!signal.aborted) {
    const today = businessDay(await now());
    if (day === undefined) {
      const yesterday = new Date(rollupWindow(today).startMs - 86400000)
        .toISOString()
        .slice(0, 10);
      day = progress ? await progress.start(yesterday) : yesterday;
      rollupWindow(day);
    }
    if (day > today) throw Error("Audit cursor ahead of calendar");
    while (day < today && !signal.aborted) {
      await run(day);
      if (signal.aborted) return;
      const next = nextDay(day);
      await progress?.advance(day, next);
      day = next;
    }
    if (signal.aborted) return;
    try {
      await wait();
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}

// Stream the campaign IDs at one consistent snapshot, never return cross-tenant rows.
export async function auditDay(
  c: db.Connection,
  day: string,
  emit: (report: Awaited<ReturnType<typeof readDaily>>) => unknown,
) {
  rollupWindow(day);
  let emitted = false;
  try {
    await snapshot(c, day, async (report) => {
      emitted = true;
      await emit(report);
    });
  } catch (error) {
    // Fresh Oracle DDL can invalidate the first consistent read. A new
    // transaction is safe only while no report has left this process.
    if (
      emitted ||
      !(error instanceof Error) ||
      !("errorNum" in error) ||
      error.errorNum !== 1466
    )
      throw error;
    await delay(1100);
    await snapshot(c, day, emit);
  }
}

async function snapshot(
  c: db.Connection,
  day: string,
  emit: Parameters<typeof auditDay>[2],
) {
  await c.execute("set transaction read only");
  try {
    const { resultSet } = await c.execute<[string]>(
      "select id from house_campaign where tenant_id='pp-solutions' order by created_seq",
      [],
      { resultSet: true },
    );
    if (!resultSet) throw Error("Missing campaign cursor");
    try {
      for (;;) {
        const rows = await resultSet.getRows(50);
        if (!rows.length) return;
        for (const [id] of rows) {
          const report = await readDaily(c, id, "pp-solutions", day);
          await emit(report);
        }
      }
    } finally {
      await resultSet.close();
    }
  } finally {
    await c.rollback();
  }
}
