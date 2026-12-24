import db from "oracledb";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
export async function auditPreRoll() {
  const connectString = process.env.PP_DB_CONNECT;
  assert.equal(process.env.PP_PROOF, "1");
  assert.equal(process.env.PP_PROFILE, "local");
  assert.equal(connectString, "127.0.0.1:1521/FREEPDB1");
  const get = async (path) => {
    const response = await fetch(
      "http://127.0.0.1:4321/api/v1/campaigns" + path,
      {
        redirect: "error",
        headers: { authorization: `Bearer ${process.env.REVIEWER_TOKEN}` },
        signal: AbortSignal.timeout(3500),
      },
    );
    assert.equal(response.status, 200);
    return response.json();
  };
  const campaigns = (await get("?limit=20&offset=0")).filter(
    (c) => c.name === "Demo pre-roll",
  );
  assert.equal(campaigns.length, 1);
  const id = campaigns[0].id;
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString,
  });
  try {
    const [[holds, count, micros]] = (
      await c.execute(
        "select count(*),count(distinct h.occurrence),nvl(sum(s.debit_micros),0) from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id=:id",
        { id },
      )
    ).rows;
    assert.equal(holds, count);
    assert.equal(micros, count * 20000);
    for (let attempt = 0; attempt < 40; attempt++) {
      const report = await get(`/${id}/audit`);
      if (report.freshness === "fresh" && report.count === count) {
        assert.equal(report.reconciled, true);
        assert.equal(report.spentMicros, micros);
        assert.equal(report.mismatches, 0);
        console.log("PP Ads pre-roll REST = Oracle", { count, micros });
        return count;
      }
      await delay(250);
    }
    throw Error("No matching fresh audit");
  } finally {
    await c.close();
  }
}
