import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import db from "oracledb";

const { PP_PROOF, PP_DB_CONNECT, PP_PROFILE, DB_PASS } = process.env;
assert.equal(PP_PROFILE, "local");
assert.equal(PP_PROOF, "1");
assert.equal(PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: DB_PASS,
  connectString: PP_DB_CONNECT,
});
try {
  const { rows } =
    await c.execute(`select h.state,count(*),count(s.occurrence),nvl(sum(s.debit_micros),0),
 count(case when h.state=s.result_state and s.debit_micros=case when h.state='spent' then h.micros else 0 end then null else 1 end)
 from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence group by h.state order by h.state`);
  console.log(JSON.stringify(rows));
  if (process.argv[2] !== "--progress") {
    const evidence = JSON.parse(readFileSync(process.argv[2], "utf8"));
    for (const n of [evidence.releases, evidence.confirmations])
      assert.ok(Number.isSafeInteger(n) && n > 0);
    // ness-balance verifies 1 release + 12 confirmations. receipt-cost adds 21 releases.
    const releases = 1 + 21 + evidence.releases;
    const spent = 12 + evidence.confirmations;
    assert.deepEqual(rows, [
      ["released", releases, releases, 0, 0],
      ["spent", spent, spent, spent * 20000, 0],
    ]);
    const { rows: times } = await c.execute(
      `select recorded_ms from ad_settlement where result_state='spent' order by recorded_ms offset 12 rows`,
    );
    assert.equal(times.length, 516);
    const first = times[0][0] / 1000,
      last = times.at(-1)[0] / 1000;
    const overlap =
      Math.min(last, evidence.k6.finish, evidence.jmeter.finish) -
      Math.max(first, evidence.k6.start, evidence.jmeter.start);
    console.log(JSON.stringify({ first, last, overlap }));
    assert.ok(overlap >= 7000);
    for (let i = 1; i < times.length; i++)
      assert.ok(times[i][0] - times[i - 1][0] < 60000);
    assert.deepEqual(evidence.exit, { run: 0, jm: 0, qoe: 0 });
    assert.deepEqual(evidence.k6.misses, []);
    assert.deepEqual(evidence.jmeter.misses, []);
    assert.deepEqual(evidence.hls.misses, []);
  }
} finally {
  await c.close();
}
