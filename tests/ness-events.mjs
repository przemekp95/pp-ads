import assert from "node:assert/strict";
import db from "oracledb";
import { setTimeout as delay } from "node:timers/promises";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
try {
  for (let i = 0; i < 60; i++) {
    const rows = (
      await c.execute(`select o.event_type,count(*),count(r.event_id),sum(case when o.status='done' then 1 else 0 end)
 from ad_outbox o left join ad_event_receipt r on r.event_id=o.event_id and r.tenant_id=o.tenant_id
 where o.campaign_id in (select campaign_id from ad_hold group by campaign_id having count(distinct session_id)>0)
 group by o.event_type order by 1`)
    ).rows;
    if (
      rows.every(
        ([, total, received, done]) => total === received && done === total,
      )
    ) {
      console.log("Outbox", JSON.stringify(rows));
      const n = Object.fromEntries(rows.map(([k, v]) => [k, v]));
      assert.equal(n.AdImpressionConfirmed, 7);
      assert.equal(n.AdCompleted, 7);
      assert.equal(n.SettlementRecorded, 8);
      break;
    }
    if (i === 59) throw Error("Worker backlog did not drain");
    await delay(100);
  }
} finally {
  await c.close();
}
