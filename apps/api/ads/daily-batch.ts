import { setTimeout as delay } from "node:timers/promises";
import type db from "oracledb";
import { businessDay } from "./reservations.js";
import { readDaily } from "./daily-audit.js";
import { rollupWindow } from "./rollups.js";

export async function watchDays(
  signal: AbortSignal,
  run: (day: string) => Promise<void>,
  now = Date.now,
  wait = () => delay(60000, undefined, { signal }),
) {
  let previous = "";
  while (!signal.aborted) {
    const today = businessDay(now());
    const day = new Date(rollupWindow(today).startMs - 86400000)
      .toISOString()
      .slice(0, 10);
    if (day !== previous) {
      await run(day);
      previous = day;
    }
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
  emit: (report: Awaited<ReturnType<typeof readDaily>>) => void,
) {
  rollupWindow(day);
  let emitted = false;
  try {
    await snapshot(c, day, (report) => {
      emitted = true;
      emit(report);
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
        for (const [id] of rows)
          emit(await readDaily(c, id, "pp-solutions", day));
      }
    } finally {
      await resultSet.close();
    }
  } finally {
    await c.rollback();
  }
}
