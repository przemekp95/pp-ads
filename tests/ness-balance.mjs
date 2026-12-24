import db from "oracledb";
import assert from "node:assert/strict";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
try {
  const { rows } = await c.execute(
    "select a.state,count(*),sum(s.debit_micros),count(distinct a.occurrence) from ad_hold a left join ad_settlement s on s.occurrence=a.occurrence group by a.state order by a.state",
  );
  assert.deepEqual(rows, [
    ["released", 1, 0, 1],
    ["spent", 12, 240000, 12],
  ]);
  console.log("Oracle", rows);
} finally {
  await c.close();
}
