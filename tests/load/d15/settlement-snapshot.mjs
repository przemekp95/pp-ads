import db from "oracledb";
if (
  process.env.PP_DB_CONNECT !== "pp-oracle:1521/FREEPDB1" ||
  process.env.PP_SERVICE !== "ads" ||
  process.env.PP_PROFILE !== "local"
)
  throw Error("Expected local Ads pod");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
try {
  const q = `select (select count(*) from ad_hold), (select count(*) from ad_settlement),
(select count(*) from ad_hold h join ad_settlement s on s.occurrence=h.occurrence where h.state='spent' and s.result_state='spent' and h.micros=s.debit_micros and s.debit_micros=20000),
(select nvl(sum(debit_micros),0) from ad_settlement),
(select nvl(sum(spent_micros),0) from ad_balance),
(select nvl(sum(spent_micros),0) from ad_daily),
(select nvl(sum(debit),0) from ad_report),
(select nvl(sum(spent_count),0) from ad_report),
(select count(*) from ad_report_signal q full outer join ad_report r on r.campaign_id=q.campaign_id
 where q.campaign_id is null or r.campaign_id is null or r.revision<>q.revision
 or r.generated_at is null or nvl(r.mismatches,-1)<>0),
(select count(*) from ad_balance b full outer join ad_report r on r.campaign_id=b.campaign_id
 where b.campaign_id is null or r.campaign_id is null or b.mismatches<>0
 or b.spent_count<>nvl(r.spent_count,-1) or b.debit_micros<>nvl(r.debit,-1)
 or b.spent_micros<>b.debit_micros),
(select count(*) from ad_hold h join ad_settlement s on s.occurrence=h.occurrence
 where h.state='released' and s.result_state='released' and s.debit_micros=0) from dual`;
  for (let i = 0; i < 31; i++) {
    const a = (await c.execute(q)).rows[0];
    if (!a[8] || i === 30) {
      if (process.env.PP_MIX === "three") {
        const { rows } = await c.execute(
          `select json_value(r.payload,'$.placement'),nvl(b.spent_count,0)
           from house_campaign h join house_revision r
           on r.campaign_id=h.id and r.version=h.version
           left join ad_balance b on b.campaign_id=h.id
           where json_value(r.payload,'$.status')='running'`,
        );
        const counts = new Map(rows);
        if (rows.length !== 3 || counts.size !== 3)
          throw Error("Expected one campaign per placement");
        for (const key of ["pre-roll", "mid-roll", "post-roll"]) {
          if (!counts.has(key)) throw Error("Missing " + key);
          a.push(counts.get(key));
        }
      }
      console.log(a.join(" "));
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
} finally {
  await c.close();
}
