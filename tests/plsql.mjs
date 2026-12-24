import assert from "node:assert/strict";
import db from "oracledb";
import { localOracle } from "../dist/packages/contracts/local-oracle.js";

assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_PROFILE, "local");
const connectString = localOracle(process.env.PP_DB_CONNECT);
assert.equal(connectString, "127.0.0.1:1521/FREEPDB1");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString,
});
const out = { dir: db.BIND_OUT, type: db.NUMBER };
const source = `select a.occurrence,a.state,a.micros,s.result_state,
 case when :fault=1 and a.state='spent' then s.debit_micros+1 else s.debit_micros end debit
 from ad_hold a left join ad_settlement s on s.occurrence=a.occurrence`;
const query = `with entries as (${source})
 select count(*),sum(case when state='spent' then micros else 0 end),nvl(sum(debit),0),
 count(case when state='held' and result_state is null
 or state=result_state and debit=case when state='spent' then micros else 0 end
 then null else 1 end)
 from entries`;
async function reconcile(fault) {
  const block = `declare
 n number; expected number; actual number; drift number;
 begin
 ${query.replace("from entries", "into n,expected,actual,drift from entries")};
 if n=0 then raise_application_error(-20001,'Missing synthetic rows'); end if;
 :n:=n; :expected:=expected; :actual:=actual; :drift:=drift;
 end;`;
  return (
    await c.execute(block, {
      fault,
      n: out,
      expected: out,
      actual: out,
      drift: out,
    })
  ).outBinds;
}
try {
  await c.execute("set transaction read only");
  const good = await reconcile(0);
  assert.equal(good.drift, 0);
  assert.ok(good.expected > 0);
  assert.equal(good.expected, good.actual);
  const bad = await reconcile(1);
  assert.ok(
    bad.drift > 0 && bad.expected !== bad.actual,
    "PL/SQL must reject altered amounts",
  );
  console.log("PL/SQL", good, "synthetic discrepancies detected", bad.drift);
  await c.rollback();
  const table = (
    await c.execute(
      "select temporary from all_tables where owner='SYS' and table_name='PLAN_TABLE$'",
    )
  ).rows;
  assert.deepEqual(table, [["Y"]]);
  await explain("LEDGER_REAL", query.replace(":fault", "0"));
  for (const size of [10, 10000]) {
    const inputs = `with seq as (select level k from dual connect by level<=${size}),
 holds as (select k,case when mod(k,2)=0 then 'spent' else 'released' end state,20000 micros from seq),
 postings as (select k,case when mod(k,2)=0 then 20000 else 0 end debit from seq)
 `;
    const before =
      inputs +
      `select sum(case when state='spent' then micros else 0 end),
 sum((select p.debit from postings p where p.k=h.k)) from holds h`;
    const after =
      inputs +
      `select sum(case when state='spent' then micros else 0 end),
 sum(p.debit) from holds h left join postings p on h.k=p.k`;
    for (const [name, sql] of [
      ["SCALAR", before],
      ["JOINED", after],
    ]) {
      const start = performance.now();
      const result = (await c.execute(sql)).rows;
      const elapsed = performance.now() - start;
      assert.deepEqual(result, [[size * 10000, size * 10000]]);
      console.log(name, size, elapsed.toFixed(2), "ms", result[0]);
      await explain(name + size, sql);
    }
  }
} finally {
  await c.rollback();
  await c.close();
}
async function explain(label, sql) {
  assert.match(label, /^[A-Z_0-9]+$/);
  await c.execute(
    `explain plan set statement_id='${label}' into sys.plan_table$ for ${sql}`,
  );
  const rows = (
    await c.execute(
      "select plan_table_output from table(dbms_xplan.display('SYS.PLAN_TABLE$',:label,'BASIC +COST +ROWS'))",
      { label },
    )
  ).rows;
  assert.ok(
    rows.some(([line]) => line.includes("SELECT STATEMENT")),
    rows[0]?.[0],
  );
  console.log(label, rows.flat().join("\n"));
  await c.rollback();
}
