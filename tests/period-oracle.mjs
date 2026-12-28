import { reviewTrial } from "./period-review.mjs";
import {
  auditDay,
  watchDays,
  dailyProgress,
} from "../dist/apps/api/ads/daily-batch.js";
import { randomUUID, randomBytes, createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { seedCampaign } from "./ads-fixture.mjs";
import { migrateHouse, migrateDecisions } from "../dist/apps/api/ads/index.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { readDaily } from "../dist/apps/api/ads/daily-audit.js";
import {
  closedStatement,
  provisionPeriods,
  closeDay,
  reverseClosed,
} from "../dist/apps/api/ads/period-close.js";
process.env.REPORT_SIGNING_KEY = randomBytes(32).toString("hex");
const approvalKey = randomBytes(32).toString("hex");
const campaign = randomUUID(),
  day = "2025-03-30",
  stamp = Date.parse(day + "T10:00:00Z");
const stop = await isolatedOracle();
try {
  await migrateHouse();
  await migrateDecisions();
  await transaction(provisionPeriods);
  const first = randomUUID();
  await transaction(async (c) => {
    const outcome = await seedCampaign(c, campaign);
    for (const [occ, mode] of [
      [first, "csai"],
      [randomUUID(), "ssai"],
    ]) {
      await c.execute(
        "insert into ad_choice(occurrence,fingerprint,outcome,reason) values(:occ,'fixture',:outcome,'selected')",
        { occ, outcome },
      );
      await c.execute(
        "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms,state) values(:occ,:campaign,1,20000,:dayKey,:stamp,:expires,'spent')",
        { occ, campaign, dayKey: day, stamp, expires: stamp + 60000 },
      );
      await c.execute(
        "insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms) values(:occ,'spent',20000,:stamp)",
        { occ, stamp },
      );
      for (const kind of [
        "first-frame",
        "start",
        "q1",
        "q2",
        "q3",
        "click",
        "complete",
      ]) {
        await c.execute(
          "insert into ad_playback_event(event_id,occurrence,event_type,source_kind,playback_mode,at_ms,received_ms,media_ms,frames,automated,verdict) values(:eid,:occ,:kind,'player',:playback,:stamp,:stamp,0,1,0,'accepted')",
          { eid: randomUUID(), occ, kind, playback: mode, stamp },
        );
      }
    }
  });
  const report = await transaction((c) =>
    readDaily(c, campaign, "pp-solutions", day),
  );
  assert.equal(report.reconciled, true);
  const batch = [];
  await transaction((c) => auditDay(c, day, (value) => batch.push(value)));
  assert.deepEqual(batch, [report]);
  // Each operator acquires a fresh connection lease. Crash after output but
  // before progress commit, then recover the same day and two more days.
  const deliveries = [];
  const watch = (fail) =>
    transaction(async (c) => {
      const ctrl = new AbortController();
      await watchDays(
        ctrl.signal,
        (date) =>
          auditDay(c, date, async (value) => {
            deliveries.push(value.day);
            if (fail && date === day) throw Error("broken sink");
          }),
        () => Date.parse("2025-04-02T03:00:00Z"),
        async () => ctrl.abort(),
        dailyProgress(c, fail ? "2025-03-29" : undefined),
      );
    });
  await assert.rejects(watch(true), /broken sink/);
  assert.equal(
    await transaction((c) => dailyProgress(c).start("2025-04-01")),
    day,
  );
  await watch(false);
  await watch(false);
  assert.deepEqual(deliveries, [
    "2025-03-29",
    day,
    day,
    "2025-03-31",
    "2025-04-01",
  ]);
  assert.equal(
    await transaction((c) => dailyProgress(c).start("2025-04-01")),
    "2025-04-02",
  );
  await assert.rejects(
    transaction((c) => dailyProgress(c).advance(day, "2025-03-31")),
    /Concurrent/,
  );
  assert.equal(report.debit, 40000);
  assert.equal(report.balance, 60000);
  await transaction(async (c) => {
    await c.execute(
      "update ad_balance set mismatches=1 where campaign_id=:campaign",
      { campaign },
    );
    const broken = await readDaily(c, campaign, "pp-solutions", day);
    assert.equal(broken.reconciled, false);
    await c.rollback();
  });
  assert.match(report.csv, /csai,1,1,1,1,1,1,1,1,1,1/);
  assert.match(report.csv, /ssai,1,1,1,1,1,1,1,1,1,1/);
  await assert.rejects(
    transaction((c) => readDaily(c, campaign, "foreign", day)),
    /Not Found/,
  );
  await assert.rejects(
    transaction((c) => closeDay(c, campaign, "2099-01-01")),
    /open/,
  );
  const request = {
    campaign,
    day,
    occurrence: first,
    reason: "synthetic test",
    debit: 20000,
  };
  const approval = createHmac("sha256", approvalKey)
    .update(JSON.stringify(Object.values(request)))
    .digest("hex");
  const reverse = () =>
    transaction((c) => reverseClosed(c, request, approval, approvalKey));
  await assert.rejects(reverse(), /ORA-02291/);
  assert.equal(
    await transaction((c) => closeDay(c, campaign, day)),
    report.sha256,
  );
  await assert.rejects(
    transaction((c) => closeDay(c, campaign, day)),
    /ORA-00001/,
  );
  assert.equal(await reverse(), -20000);
  await assert.rejects(reverse(), /ORA-00001/);
  await assert.rejects(
    transaction((c) => c.execute("delete from ad_counter_entry")),
    /Append only/,
  );
  assert.deepEqual(
    await transaction((c) => readDaily(c, campaign, "pp-solutions", day)),
    report,
  );
  await transaction(async (c) => {
    await c.execute(
      "update ad_balance set debit_micros=debit_micros+10000 where campaign_id=:campaign",
      { campaign },
    );
    assert.equal(
      (await readDaily(c, campaign, "pp-solutions", day)).reconciled,
      false,
    );
    const statement = await closedStatement(c, campaign, day);
    assert.equal(statement.csv, report.csv);
    assert.equal(statement.net, 20000);
    assert.equal(statement.corrections, -20000);
    await c.rollback();
  });
  console.log(
    JSON.stringify({
      campaign,
      day,
      sha256: report.sha256,
      debit: report.debit,
      correction: -20000,
      deliveries,
      reviews: await reviewTrial(),
      balance: report.balance,
    }),
  );
} finally {
  await stop();
}
