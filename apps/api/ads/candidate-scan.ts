import { hintMetrics } from "./candidate-hints.js";
import type db from "oracledb";
import { rank, type Candidate } from "./rank.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";
export type Row = [
  spent: number,
  dailySpent: number,
  contacts: number,
  origin: number | null,
  baseline: number | null,
  id: string,
  version: number,
  spot: string | null,
  startMs: number,
  endMs: number,
  pace: "even" | "fast",
  priority: number,
  budget: number,
  daily: number,
  cpm: number,
  cap: number,
  peers?: number,
  nextBudget?: number | null,
];
export type Recheck = {
  needsFullScan?: boolean;
  snapshot?: { rows: Row[]; winner: Candidate; from: number; until: number };
};
let reused = 0;
let scans = 0,
  large = 0,
  slow = 0,
  peers = 0,
  peak = 0;
export function scanMetrics() {
  return (
    [
      `pp_campaign_rechecks_reused_total ${reused}`,
      `pp_campaign_scans_total ${scans}`,
      `pp_campaign_scans_over_500_total ${large}`,
      `pp_campaign_choices_over_150ms_total ${slow}`,
      `pp_campaign_top_tier_max_rows ${peers}`,
      `pp_campaign_scan_max_rows ${peak}`,
      hintMetrics(),
    ].join("\n") + "\n"
  );
}
// One statement snapshot. Carry only the previous winner across fetches.
// Each comparison uses the same occurrence and clock for the entire scan.
export async function scanCandidates(
  cursor: Pick<db.ResultSet<Row>, "getRows" | "close">,
  context: BreakContext,
  now: number,
  cache: Recheck = {},
): Promise<Outcome & { hold?: { micros: number; stamp: number } }> {
  const prior = cache.snapshot;
  cache.snapshot = undefined;
  cache.needsFullScan = false;
  let count = 0,
    winner: Candidate | undefined;
  let outcome = rank(context, [], now);
  try {
    while (true) {
      const rows = await cursor.getRows(256);
      if (!rows.length) break;
      count += rows.length;
      const tierSize = rows[0][16] ?? 0;
      peers = Math.max(peers, tierSize);
      // A single short page is the entire snapshot. Never reuse partial results.
      if (
        prior &&
        count === rows.length &&
        rows.length === prior.rows.length &&
        now >= prior.from &&
        now < prior.until &&
        now < context.expires &&
        rows.every(
          (row, i) =>
            row.length === prior.rows[i].length &&
            row.every((v, j) => v === prior.rows[i][j]),
        )
      ) {
        reused++;
        const h = prior.winner.house;
        if (!h.spot) throw Error("Missing spot");
        return {
          result: {
            fill: true,
            campaign: h.id,
            version: h.version,
            spot: h.spot,
          },
          reason: "selected",
          hold: { micros: h.cpm * 10, stamp: now },
        };
      }
      const batch: Candidate[] = rows.map(
        ([
          spent,
          dailySpent,
          contacts,
          origin,
          baseline,
          id,
          version,
          spot,
          startMs,
          endMs,
          pace,
          priority,
          budget,
          daily,
          cpm,
          cap,
        ]) => ({
          // These equality predicates are fixed in the eligible CTE.
          house: {
            publisher: context.publisher,
            content: context.content,
            placement: context.placement,
            category: context.category,
            status: "running",
            id,
            version,
            spot,
            start: new Date(startMs).toISOString(),
            end: new Date(endMs).toISOString(),
            pace,
            priority,
            budget,
            daily,
            cpm,
            cap,
          },
          spent,
          dailySpent,
          contacts,
          resumedAtMs: origin ?? undefined,
          spentAtResumeMicros: baseline ?? undefined,
        }),
      );
      if (winner) batch.push(winner);
      outcome = rank(context, batch, now);
      const result = outcome.result;
      if (result.fill) {
        winner = batch.find((row) => row.house.id === result.campaign);
        if (!winner) throw Error("Missing campaign");
        cache.needsFullScan =
          (tierSize > rows.length &&
            (winner.spent !== 0 || winner.house.pace !== "fast")) ||
          (rows[0][17] != null &&
            (winner.house.pace !== "fast" ||
              winner.house.budget - winner.spent <= rows[0][17]));
        if (
          !cache.needsFullScan &&
          count === rows.length &&
          rows.length < 256 &&
          batch.every(
            ({ house: h }) =>
              h.pace === "fast" &&
              Date.parse(h.start) <= now &&
              now < Date.parse(h.end),
          )
        ) {
          cache.snapshot = {
            rows,
            winner,
            from: Math.max(...batch.map((x) => Date.parse(x.house.start))),
            until: Math.min(...batch.map((x) => Date.parse(x.house.end))),
          };
        }
      }
      if (rows.length < 256) break;
    }
    return winner
      ? { ...outcome, hold: { micros: winner.house.cpm * 10, stamp: now } }
      : outcome;
  } finally {
    scans++;
    if (count > 500) large++;

    peak = Math.max(peak, count);
    await cursor.close();
  }
}

export async function observeChoice<T>(work: () => Promise<T>) {
  const start = performance.now();
  try {
    return await work();
  } finally {
    if (performance.now() - start > 150) slow++;
  }
}
