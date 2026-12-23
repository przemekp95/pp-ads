import assert from "node:assert/strict";
import db from "oracledb";

const connectString = "127.0.0.1:15317/FREEPDB1";
const campaign = "select id from PP_DEMO.CAMPAIGN where id=1";
const catalog =
  "select title from PP_STREAM.STREAM_CATALOG where film_id='orbita'";

async function initializeFreshAds(ads) {
  const tables = await ads.execute(
    "select table_name from user_tables where table_name='CAMPAIGN'",
  );
  if (tables.rows.length) return;
  const { connect, migrate, migrateAds } =
    await import("../dist/apps/api/ads/index.js");
  await connect();
  try {
    await migrate();
    await migrateAds();
  } finally {
    await db.getPool().close(0);
  }
}

const ads = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString,
});
try {
  await initializeFreshAds(ads);
  assert.deepEqual((await ads.execute(campaign)).rows, [[1]]);
  const stream = await db.getConnection({
    user: "PP_STREAM",
    password: process.env.STREAM_PASS,
    connectString,
  });
  try {
    assert.deepEqual((await stream.execute(catalog)).rows, [["Orbita"]]);
    // Reuse the exact owner queries so a misspelled object cannot pass as a denial.
    await assert.rejects(ads.execute(catalog), { errorNum: 942 });
    await assert.rejects(stream.execute(campaign), { errorNum: 942 });
    console.log(
      "Oracle: both owner reads passed, both cross-schema reads denied (ORA-00942)",
    );
  } finally {
    await stream.close();
  }
} finally {
  await ads.close();
}
