import { openStatus } from "../apps/api/ads/event-order.ts";
import assert from "node:assert/strict";
import { runEventBatch } from "../apps/api/ads/event-worker.ts";
import test from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateEvents } from "../apps/api/ads/events.ts";

test("outbox ownership and receipts stay consistent after an upgrade and retries", async (t) => {
  const close = await isolatedOracle();
  try {
    const c = await db.getConnection();
    try {
      const run = (s) => c.execute(s);
      await run(
        "create table house_campaign(id varchar2(36) primary key,tenant_id varchar2(64) not null)",
      );
      await run(
        "create table ad_hold(occurrence varchar2(36) primary key,campaign_id varchar2(36) not null)",
      );
      await run("insert into house_campaign values ('c','owner')");
      await run("insert into house_campaign values ('d','other')");
      await run("insert into ad_hold values ('h','c')");
      await migrateEvents(c);
      await migrateEvents(c);
      assert.deepEqual(
        (
          await run(
            "select ini_trans,pct_free from user_tables where table_name='AD_OUTBOX'",
          )
        ).rows,
        [[16, 20]],
      );
      assert.deepEqual(
        (
          await run(
            "select index_name,ini_trans from user_indexes where index_name in ('AD_EVENT_READY','AD_EVENT_OPEN','AD_EVENT_STATUS_PAGE') order by index_name",
          )
        ).rows,
        [
          ["AD_EVENT_OPEN", 16],
          ["AD_EVENT_READY", 16],
          ["AD_EVENT_STATUS_PAGE", 16],
        ],
      );
      await run(`insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms,status,owner_token,lease_ms)
        select 'check-'||s,'owner','c','AdReserved',0,s,
        case when s='processing' then 'lease' end,case when s='processing' then 1 end
        from (select column_value s from table(sys.odcivarchar2list('done','pending','processing','dead','retry')))`);
      assert.deepEqual(
        (
          await run(
            `select /*+ index(o ad_event_open) */ status from ad_outbox o where ${openStatus} is not null order by status`,
          )
        ).rows,
        [["dead"], ["pending"], ["processing"], ["retry"]],
      );
      await c.rollback();
      const insert =
        "insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms) values ('e','owner','c','h','AdReserved',0)";
      await assert.rejects(run(insert.replace("'owner'", "'other'")), {
        errorNum: 2291,
      });
      await assert.rejects(run(insert.replace("'owner','c'", "'other','d'")), {
        errorNum: 2291,
      });
      await run(insert);
      const receipt =
        "insert into ad_event_receipt values ('e','owner','c','AdReserved',0)";
      await assert.rejects(run(receipt.replace("AdReserved", "Wrong")), {
        errorNum: 2291,
      });
      await run(receipt);
      // Existing receipt simulates a crash between effect and ACK.
      await run(
        "update ad_outbox set status='processing',attempts=1,owner_token='old',lease_ms=0 where event_id='e'",
      );
      await c.commit();
      const one = t.mock.method(db.Connection.prototype, "execute");
      const many = t.mock.method(db.Connection.prototype, "executeMany");
      for (const size of [2, 32, 100]) {
        await run(`insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms,status,attempts)
          select 'mix-${size}-'||level,'owner','c','AdReserved',0,
            case when level=1 then 'retry' else 'pending' end,
            case when level=1 then 1 else 0 end from dual connect by level<=${size === 2 ? 1 : size}`);
        await c.commit();
        one.mock.resetCalls();
        many.mock.resetCalls();
        const start = performance.now();
        const result = await runEventBatch({ batchSize: size });
        const calls = one.mock.callCount() + many.mock.callCount();
        console.log({ size, calls, ms: performance.now() - start });
        assert.equal(result.acked, size);
        assert.equal(result.fallback, false);
        assert.equal(calls, 2);
      }
      assert.deepEqual(
        (await run("select count(*) from ad_event_receipt")).rows,
        [[134]],
      );
      assert.deepEqual(
        (
          await run(
            "select action,attempt from ad_event_history where event_id='e' order by seq",
          )
        ).rows,
        [
          ["reclaimed", 2],
          ["done", 2],
        ],
      );
      assert.deepEqual(
        (
          await run(
            "select count(*) from ad_outbox where status='done' and owner_token is null and lease_ms is null and attempts=2",
          )
        ).rows,
        [[4]],
      );
    } finally {
      await c.close();
    }
  } finally {
    await close();
  }
});
