import { readFileSync } from "node:fs";
import db from "oracledb";
import assert from "node:assert/strict";
assert.equal(process.env.PP_PROFILE, "local");
assert.equal(process.env.PP_SERVICE, undefined);
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
try {
  assert.deepEqual((await c.execute("select count(*) from ad_hold")).rows, [
    [34],
  ]);
  const [[id, v, micros, spot]] = (
    await c.execute(
      "select h.campaign_id,h.version,h.micros,r.spot_id from ad_hold h join house_revision r on r.campaign_id=h.campaign_id and r.version=h.version where h.state='released' group by h.campaign_id,h.version,h.micros,r.spot_id order by count(*) desc fetch first 1 row only",
    )
  ).rows;
  await c.execute(
    "insert into ad_choice(occurrence,fingerprint,outcome,reason) select 'bulk-'||level,'proof',:data,'fixture' from dual connect by level<=57560",
    { data: JSON.stringify({ fill: true, campaign: id, version: v, spot }) },
  );
  await c.execute(
    "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms,state) select occurrence,:id,:v,:micros,'1970-01-01',0,1,'released' from ad_choice where reason='fixture'",
    { id, v, micros },
  );
  await c.execute(
    "insert into ad_settlement select occurrence,'released',0,2 from ad_hold where occurrence like 'bulk-%'",
  );
  await c.commit();
  const stats = readFileSync(
    new URL("../../../scripts/ledger-stats.sql", import.meta.url),
    "utf8",
  );
  await c.execute(stats.trim().replace(/\/$/, ""));
  assert.deepEqual(
    (
      await c.execute(
        "select table_name,num_rows from user_tables where table_name in ('AD_HOLD','AD_SETTLEMENT') order by table_name",
      )
    ).rows,
    [
      ["AD_HOLD", 57594],
      ["AD_SETTLEMENT", 57594],
    ],
  );
} finally {
  await c.close();
}
