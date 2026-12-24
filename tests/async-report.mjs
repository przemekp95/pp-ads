import assert from "node:assert/strict";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction, withConnection } from "../apps/api/ads/db.ts";
import { migrateLedger } from "../apps/api/ads/ledger.ts";
import * as reports from "../apps/api/ads/reporting.ts";

assert.equal(typeof reports.refreshReports, "function");
const {
  migrateReporting,
  readReport,
  markReportDirty,
  refreshReports,
  startReporting,
} = reports;
const close = await isolatedOracle();
try {
  const read = () => transaction((c) => readReport(c, "A"));
  await transaction(async (c) => {
    await c.execute(
      "create table ad_hold(occurrence varchar2(36) primary key,campaign_id varchar2(36),state varchar2(10),micros number,expires_ms number)",
    );
    await migrateLedger(c);
    await c.execute("create table house_campaign(id varchar2(36) primary key)");
    await c.execute("insert into house_campaign values ('empty')");
    await c.execute(`insert all
 into ad_hold values('1','A','spent',7,0)
 into ad_hold values('2','A','released',3,0)
 into ad_hold values('3','A','held',9,0)
 into ad_hold values('4','B','spent',10,0)
 select 1 from dual`);
    await c.execute("insert into ad_settlement values('1','spent',8,1)");
    await migrateReporting(c);
    await migrateReporting(c);
  });
  assert.equal((await read()).freshness, "pending");
  await transaction(async (c) => {
    const empty = await readReport(c, "empty");
    assert.equal(empty.freshness, "fresh");
    assert.equal(empty.reconciled, true);
    assert.equal(empty.holds, 0);
    assert.equal(empty.spentMicros, 0);
    assert.equal((await readReport(c, "unknown")).freshness, "pending");
    await c.execute("insert into ad_hold values('5','empty','held',9,0)");
    assert.equal((await readReport(c, "empty")).freshness, "pending");
    await markReportDirty(c, "empty");
    assert.equal((await readReport(c, "empty")).freshness, "pending");
  });
  await Promise.all([refreshReports(), refreshReports()]);
  const bad = await read();
  assert.equal(bad.mismatches, 2);
  assert.equal(bad.reconciled, false);
  assert.equal(bad.spentMicros, 8);
  assert.equal(bad.expectedMicros, 7);
  assert.equal(bad.holds, 3);
  assert.equal(bad.settlements, 1);
  await withConnection(async (lock) => {
    await lock.execute(
      "select campaign_id from ad_report where campaign_id='A' for update",
    );
    await transaction(async (c) => {
      c.callTimeout = 3000;
      await c.execute(
        "update ad_settlement set debit_micros=7 where occurrence='1'",
      );
      await c.execute("insert into ad_settlement values('2','released',0,2)");
      await markReportDirty(c, "A");
      await markReportDirty(c, "A");
    });
    await refreshReports();
    assert.equal((await read()).freshness, "stale");
    await lock.rollback();
  });
  await transaction((c) =>
    c.execute(
      "create trigger fail_publish before update on ad_report begin raise_application_error(-20001,'test'); end;",
    ),
  );
  await assert.rejects(refreshReports(), /ORA-20001/);
  assert.equal((await read()).freshness, "stale");
  await transaction((c) => c.execute("drop trigger fail_publish"));
  const stop = startReporting();
  try {
    for (let i = 0; i < 100 && (await read()).freshness !== "fresh"; i++)
      await new Promise((r) => setTimeout(r, 100));
  } finally {
    await stop();
  }
  const good = await read();
  assert.equal(good.freshness, "fresh");
  assert.ok(Date.parse(good.generatedAt));
  assert.equal(good.matched, 2);
  assert.equal(good.finalized, 2);
  assert.equal(good.reconciled, true);
  assert.equal(good.spentMicros, 7);
  await withConnection(async (c) => {
    await markReportDirty(c, "A");
    await c.rollback();
  });
  await refreshReports();
  assert.deepEqual(await read(), good);
  // Commit a later signal while the worker is publishing an earlier snapshot.
  await transaction(async (c) => {
    await c.execute(`create trigger late_signal after update on ad_report for each row
      declare pragma autonomous_transaction;
      p_campaign varchar2(36):=:new.campaign_id;
      begin
        ${reports.dirtySql}
        commit;
      end;`);
    await markReportDirty(c, "A");
  });
  await refreshReports();
  assert.equal((await read()).freshness, "stale");
  await transaction((c) => c.execute("drop trigger late_signal"));
  await refreshReports();
  assert.equal((await read()).freshness, "fresh");
  for (const table of ["ad_report", "ad_report_signal"]) {
    await transaction(async (c) => {
      await c.execute(`truncate table ${table}`);
      await migrateReporting(c);
    });
    assert.equal((await read()).freshness, "pending");
    await refreshReports();
    assert.equal((await read()).reconciled, true);
  }
  console.log("Oracle async report OK");
} finally {
  await close();
}
