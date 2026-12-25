import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction } from "../apps/api/ads/db.ts";
import { claimSql, readyIndex } from "../apps/api/ads/event-order.ts";
import { oracleMillis } from "../apps/api/ads/clock.ts";
import assert from "node:assert/strict";
// Reference ordering before the sparse queue index. Disposable Oracle only.
const before = `select event_id,tenant_id,campaign_id,event_type,attempts,status,next_ms
 from ad_outbox where (status in ('pending','retry') and next_ms<=${oracleMillis})
 or (status='processing' and lease_ms<=${oracleMillis})
 order by case when status='processing' then lease_ms when next_ms=0 then created_ms else next_ms end,created_ms,event_id for update skip locked`;
const close = await isolatedOracle();
try {
  await transaction(async (c) => {
    await c.execute(
      "create table ad_outbox(event_id varchar2(160) primary key,tenant_id varchar2(64),campaign_id varchar2(36),event_type varchar2(32),attempts number,status varchar2(12),next_ms number,lease_ms number,created_ms number)",
    );
    await c.execute(
      "create index ad_event_due on ad_outbox(status,next_ms,lease_ms)",
    );
    await c.execute(
      "insert into ad_outbox select lpad(level,36,'0'),'t','a','test',0,case when level>154158 then 'done' when mod(level,10)=0 then 'processing' when mod(level,11)=0 then 'retry' else 'pending' end,case when mod(level,11)=0 then level+10 else 0 end,level+30,floor(level/3) from dual connect by level<=170000",
    );
    await c.commit();
    await c.execute(
      "begin dbms_stats.gather_table_stats(user,'AD_OUTBOX',cascade=>true);end;",
    );
    const sample = async (sql) => {
      const t = performance.now();
      const { resultSet } = await c.execute(sql, [], {
        resultSet: true,
        prefetchRows: 0,
        fetchArraySize: 96,
      });
      const rows = await resultSet.getRows(96);
      await resultSet.close();
      await c.rollback();
      return [rows, Math.round((performance.now() - t) * 100) / 100];
    };
    let original;
    for (const sql of [before, claimSql]) {
      if (sql === claimSql) await c.execute(readyIndex);
      await c.execute("explain plan for " + sql);
      const plan = (
        await c.execute(
          "select operation,options,object_name from plan_table order by id",
        )
      ).rows;
      if (sql === claimSql) {
        assert.ok(plan.some(([, , name]) => name === "AD_EVENT_READY"));
        assert.ok(
          !plan.some(
            ([op, options]) => op === "SORT" && options === "ORDER BY",
          ),
        );
      }
      await c.execute("delete from plan_table");
      await c.commit();
      let values = [];
      for (let i = 0; i < 6; i++) {
        let [r, t] = await sample(sql);
        original ??= r;
        assert.equal(r.length, 96);
        assert.deepEqual(r, original);
        values.push(t);
      }
      console.log(
        sql === before ? "Reference fetch ms" : "Indexed fetch ms",
        values,
      );
    }
  });
} finally {
  await close();
}
