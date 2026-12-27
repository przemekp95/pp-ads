// Local, isolated finance operator. One request via stdin, no secrets on argv.
import db from "oracledb";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  closeDay,
  closedStatement,
  provisionPeriods,
  reverseClosed,
} from "../dist/apps/api/ads/period-close.js";
import { auditDay, watchDays } from "../dist/apps/api/ads/daily-batch.js";
import { readDaily } from "../dist/apps/api/ads/daily-audit.js";
const {
  PP_PROFILE,
  PP_DB_CONNECT,
  DB_PASS,
  FINANCE_APPROVAL_KEY,
  REPORT_SIGNING_KEY,
} = process.env;
assert.equal(PP_PROFILE, "local");
assert.equal(PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const input = JSON.parse(readFileSync(0, "utf8"));
const { action, campaign, day } = input;
const c = await db.getConnection({
  user: "PP_DEMO",
  password: DB_PASS,
  connectString: PP_DB_CONNECT,
});
try {
  let result;
  if (action === "batch" || action === "watch") {
    const run = (date) =>
      auditDay(c, date, (report) => console.log(JSON.stringify(report)));
    if (action === "batch") await run(day);
    else {
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      process.once("SIGTERM", () => stop.abort());
      await watchDays(stop.signal, run);
    }
  } else if (action === "audit")
    result = await readDaily(c, campaign, "pp-solutions", day);
  else if (action === "init") await provisionPeriods(c);
  else if (action === "statement")
    result = await closedStatement(c, campaign, day);
  else if (action === "close") result = await closeDay(c, campaign, day);
  else if (
    action === "reverse" &&
    FINANCE_APPROVAL_KEY &&
    REPORT_SIGNING_KEY &&
    /^[a-f0-9]{64}$/.test(REPORT_SIGNING_KEY) &&
    FINANCE_APPROVAL_KEY !== REPORT_SIGNING_KEY
  )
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
