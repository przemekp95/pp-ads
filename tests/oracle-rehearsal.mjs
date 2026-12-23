import assert from "node:assert/strict";
import db from "oracledb";
import { Ads, migrateAds } from "../apps/api/ads/ads.ts";
import { migrate } from "../apps/api/ads/campaign.ts";
import { transaction } from "../apps/api/ads/db.ts";

const [phase, port, expectedToken] = process.argv.slice(2);
assert.match(port, /^[1-9]\d{0,4}$/);
assert.match(process.env.APP_USER_PASSWORD, /^P[a-f0-9]{28}$/);
const pool = await db.createPool({
  user: "PP_DRILL",
  password: process.env.APP_USER_PASSWORD,
  connectString: `127.0.0.1:${port}/FREEPDB1`,
});
const ads = new Ads();
const rows = (sql) => transaction(async (c) => (await c.execute(sql)).rows);
const report = { count: 1, spent: 20000, retries: 0, reserved: 0 };
try {
  if (phase === "seed") {
    await migrate();
    await migrateAds();
    const decision = await ads.decide("A");
    const token = decision.xml.match(/<AdServingId>([^<]+)</)[1];
    // Discard the response after commit. Only the reservation ID reaches the retrier.
    await ads.record(token);
    assert.deepEqual(await ads.report(), report);
    process.stdout.write(token);
  } else if (phase === "empty") {
    assert.deepEqual(
      await rows(
        "select count(*) from user_tables where table_name in ('CAMPAIGN','IMPRESSIONS')",
      ),
      [[0]],
    );
  } else {
    assert.equal(phase, "verify");
    assert.deepEqual(
      await rows(
        "select count(*) from user_tables where table_name in ('CAMPAIGN','IMPRESSIONS')",
      ),
      [[2]],
      "both tables must be recovered",
    );
    assert.deepEqual(
      await rows(
        "select token, viewer, cost from impressions where charged is not null",
      ),
      [[expectedToken, "A", 20000]],
    );
    assert.deepEqual(await ads.report(), report);
    assert.deepEqual(
      await rows(
        "select count(*) from user_tab_columns where table_name='IMPRESSIONS' and column_name='DRILL_NOTE'",
      ),
      [[1]],
    );
    await migrate();
    await migrateAds();
    assert.deepEqual(await ads.record(expectedToken), { duplicate: true });
    assert.deepEqual(await ads.report(), { ...report, retries: 1 });
    assert.deepEqual(await ads.decide("A"), { reason: "Limit sesji" });
    assert.ok((await ads.decide("B")).xml);
    assert.deepEqual(await ads.report(), {
      ...report,
      retries: 1,
      reserved: 20000,
    });
    assert.deepEqual(await ads.decide("C"), { reason: "Brak budżetu" });
    console.log(
      "restored=1 spent_micro_pln=20000 retries=1 reserved_micro_pln=20000",
    );
  }
} finally {
  await pool.close(0);
}
