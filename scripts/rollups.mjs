import { connect, transaction, closeAdsPool } from "../apps/api/ads/db.js";
import {
  migrateRollups,
  refreshRollups,
  rollupWindow,
} from "../apps/api/ads/reporting.js";
import { scheduleRollups } from "./rollup-schedule.js";

const [tenant, mode, ...extra] = process.argv.slice(2);
if (!tenant?.trim() || tenant.length > 64 || !mode || extra.length)
  throw Error("Expected tenant followed by YYYY-MM-DD or --watch");
const watch = mode === "--watch";
if (!watch) rollupWindow(mode);

async function refresh(day) {
  const result = await transaction((c) => refreshRollups(c, tenant, day));
  console.log({
    day,
    rows: result.rowsAffected,
    refreshedAt: new Date().toISOString(),
  });
}

try {
  await connect();
  await transaction(migrateRollups);
  if (watch) {
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    process.once("SIGTERM", () => stop.abort());
    await scheduleRollups({
      signal: stop.signal,
      refresh,
      onFailure: (day) =>
        console.error({
          day,
          failedAt: new Date().toISOString(),
          error: "Rollup refresh failed",
        }),
    });
  } else await refresh(mode);
} finally {
  await closeAdsPool();
}
