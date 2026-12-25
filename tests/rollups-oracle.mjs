import assert from "node:assert/strict";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction } from "../apps/api/ads/db.js";
import { migrateRollups, refreshRollups } from "../apps/api/ads/reporting.js";

const close = await isolatedOracle();
try {
  await transaction(async (c) => {
    await c.execute(
      "create table ad_outbox(tenant_id varchar2(64),campaign_id varchar2(36),created_ms number,event_type varchar2(32),occurrence varchar2(36))",
    );
    await c.execute(
      "create table ad_hold(occurrence varchar2(36) primary key,campaign_id varchar2(36),session_id varchar2(36))",
    );
    await migrateRollups(c);
    await migrateRollups(c);
    await c.executeMany("insert into ad_hold values(:1,:2,:3)", [
      ["1", "a", "s"],
      ["2", "b", "s"],
      ["3", "a", null],
      ["4", "a", "t"],
    ]);
    const confirmed = "AdImpressionConfirmed";
    await c.executeMany("insert into ad_outbox values(:1,:2,:3,:4,:5)", [
      ["T", "a", 0, confirmed, "1"],
      ["T", "b", 1, confirmed, "2"],
      ["T", "a", 2, confirmed, "3"],
      ["T", "a", 3, "AdReserved", "4"],
      ["T", "a", 3600000, confirmed, "4"],
      ["T", "a", 86400000, "AdCompleted", "1"],
      ["U", "a", 4, confirmed, "1"],
    ]);
  });
  const read = () =>
    transaction(
      async (c) =>
        (
          await c.execute(
            "select hour_ms,campaign_id,event_type,event_count,confirmed_sessions from ad_event_hour order by 1,2,3",
          )
        ).rows,
    );
  const refresh = () =>
    transaction((c) => refreshRollups(c, "T", "1970-01-01"));
  await refresh();
  await refresh();
  assert.deepEqual(await read(), [
    [0, "a", "AdImpressionConfirmed", 2, 1],
    [0, "a", "AdReserved", 1, 0],
    [0, "b", "AdImpressionConfirmed", 1, 1],
    [0, null, null, 4, 1],
    [3600000, "a", "AdImpressionConfirmed", 1, 1],
    [3600000, null, null, 1, 1],
  ]);
  await transaction((c) =>
    c.execute(
      "delete from ad_outbox where tenant_id='T' and created_ms<86400000",
    ),
  );
  await refresh();
  assert.deepEqual(await read(), []);
} finally {
  await close();
}
