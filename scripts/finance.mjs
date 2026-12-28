// Local, isolated finance operator. One request via stdin, no secrets on argv.
import db from "oracledb";
import { readFileSync } from "node:fs";
const {
  PP_PROFILE,
  PP_DB_CONNECT,
  DB_PASS,
  FINANCE_APPROVAL_KEY,
  REPORT_SIGNING_KEY,
} = process.env;
if (PP_PROFILE !== "local" || PP_DB_CONNECT !== "127.0.0.1:1521/FREEPDB1")
  throw Error("Invalid finance environment");
let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  throw Error("Invalid finance request");
}
const { action, campaign, day } = input ?? {};
const validKey = (value) => /^[a-f0-9]{64}$/.test(value ?? "");
if (
  ["batch", "watch", "audit", "close", "reverse"].includes(action) &&
  !validKey(REPORT_SIGNING_KEY)
)
  throw Error("Invalid finance reporting key");
if (
  action === "reverse" &&
  (!validKey(FINANCE_APPROVAL_KEY) ||
    FINANCE_APPROVAL_KEY === REPORT_SIGNING_KEY)
)
  throw Error("Invalid finance approval key");

const { reviewHistory, excludeReview } =
  await import("../dist/apps/api/ads/period-review.js");
const { closeDay, closedStatement, provisionPeriods, reverseClosed } =
  await import("../dist/apps/api/ads/period-close.js");
const { oracleMillis } = await import("../dist/apps/api/ads/clock.js");
const { auditDay, dailyProgress, watchDays } =
  await import("../dist/apps/api/ads/daily-batch.js");
const { readDaily } = await import("../dist/apps/api/ads/daily-audit.js");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: DB_PASS,
  connectString: PP_DB_CONNECT,
});
try {
  let result;
  if (action === "batch" || action === "watch") {
    const run = (date) =>
      auditDay(
        c,
        date,
        (report) =>
          new Promise((resolve, reject) => {
            process.stdout.write(JSON.stringify(report) + "\n", (error) =>
              error ? reject(error) : resolve(),
            );
          }),
      );
    if (action === "batch") await run(day);
    else {
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      process.once("SIGTERM", () => stop.abort());
      const now = async () => {
        const stamp = (await c.execute(`select ${oracleMillis} from dual`))
          .rows?.[0]?.[0];
        if (!Number.isSafeInteger(stamp)) throw Error("Missing database clock");
        return stamp;
      };
      await watchDays(stop.signal, run, now, undefined, dailyProgress(c, day));
    }
  } else if (action === "audit")
    result = await readDaily(c, campaign, "pp-solutions", day);
  else if (action === "init") await provisionPeriods(c);
  else if (action === "reviews") result = await reviewHistory(c, campaign, day);
  else if (action === "exclude") result = await excludeReview(c, input);
  else if (action === "statement")
    result = await closedStatement(c, campaign, day);
  else if (action === "close") result = await closeDay(c, campaign, day);
  else if (action === "reverse")
    result = await reverseClosed(
      c,
      input,
      input.approval,
      FINANCE_APPROVAL_KEY,
    );
  else throw Error("Invalid finance request");
  await c.commit();
  console.log(JSON.stringify({ action, campaign, day, result }));
} finally {
  await c.close();
}
