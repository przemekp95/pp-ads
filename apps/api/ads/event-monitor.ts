import { openStatus } from "./event-order.js";
import {
  checkout,
  campaignLock,
  reportDuration,
  commitTime,
} from "./metrics.js";
import { randomBytes } from "node:crypto";
import { oracleMillis } from "./clock.js";
import { withConnection } from "./db.js";

const fields = ["claimed", "acked", "retried", "dead", "stale"] as const;
type Batch = Record<(typeof fields)[number], number> & { fallback?: boolean };
const counts: Batch = { claimed: 0, acked: 0, retried: 0, dead: 0, stale: 0 };
let failures = 0;
let fallbacks = 0;

export async function observeEventBatch<T extends Batch>(
  run: () => Promise<T>,
): Promise<T> {
  const start = Date.now();
  let result: T | undefined;
  try {
    result = await run();
    if (result.fallback) fallbacks++;
    for (const field of fields) counts[field] += result[field];
    return result;
  } catch (error) {
    failures++;
    throw error;
  } finally {
    if (
      process.env.PP_PROFILE === "local" &&
      process.env.PP_PROOF === "1" &&
      (!result || result.claimed || result.dead)
    ) {
      try {
        console.info(
          JSON.stringify({
            service: "ads",
            kind: "outbox",
            trace: randomBytes(16).toString("hex"),
            span: randomBytes(8).toString("hex"),
            start,
            end: Date.now(),
            failed: !result,
            ...Object.fromEntries(
              fields.map((key) => [key, result?.[key] ?? 0]),
            ),
          }),
        );
      } catch {
        /* The diagnostic sink cannot influence delivery. */
      }
    }
  }
}

type Snapshot = [number, number, number, number, number, number];
async function snapshot() {
  return withConnection(async (c) => {
    const result = await c.execute<Snapshot>(`select
  count(case when status='pending' then 1 end),
  count(case when status='retry' then 1 end),
  count(case when status='processing' then 1 end),
  count(case when status='dead' then 1 end),
  greatest(0,nvl(floor((${oracleMillis}-min(case
    when status='processing' then lease_ms
    when status in ('pending','retry') then greatest(created_ms,next_ms) end))/1000),0)),
  greatest(0,nvl(floor((${oracleMillis}-min(case when status!='dead' then created_ms end))/1000),0))
 from ad_outbox where ${openStatus} is not null`);
    if (!result.rows?.length) throw Error("No outbox snapshot");
    return result.rows[0];
  });
}

export async function eventMetrics(read: () => Promise<Snapshot> = snapshot) {
  const lines = fields.map((key) => `pp_outbox_${key}_total ${counts[key]}`);
  lines.push(`pp_outbox_failed_batches_total ${failures}`);
  lines.push(`pp_outbox_fallback_batches_total ${fallbacks}`);
  try {
    const values = await read();
    lines.push("pp_outbox_snapshot_ok 1");
    for (const [i, key] of [
      "pending",
      "retry",
      "processing",
      "dead",
      "due_seconds",
      "oldest_seconds",
    ].entries())
      lines.push(`pp_outbox_${key} ${values[i]}`);
  } catch {
    lines.push("pp_outbox_snapshot_ok 0");
  }
  return (
    lines.join("\n") +
    "\n" +
    checkout.text() +
    commitTime.text() +
    campaignLock.text() +
    reportDuration.text()
  );
}
