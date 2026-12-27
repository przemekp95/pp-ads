import db from "oracledb";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const [dir, phase] = process.argv.slice(2);
assert.match(dir, /^\.local\/u5\.[a-zA-Z0-9]+$/);
const { PP_DB_CONNECT, DB_PASS, PP_PROOF } = process.env;
assert.equal(PP_PROOF, "1");
assert.equal(PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const trace = JSON.parse(readFileSync(dir + "/u5.json"));
assert.equal(trace.length, 6);
const c = await db.getConnection({
  user: "PP_DEMO",
  password: DB_PASS,
  connectString: PP_DB_CONNECT,
});
try {
  for (let i = 0; i < 120; i++) {
    const [[pending]] = (
      await c.execute(
        `select count(*) from ad_outbox o left join ad_event_receipt r on r.event_id=o.event_id where o.status<>'done' or r.event_id is null`,
      )
    ).rows;
    const [[fresh]] = (
      await c.execute(
        "select count(*) from ad_report r join ad_report_signal s on r.campaign_id=s.campaign_id and s.revision=r.revision where r.generated_at is not null",
      )
    ).rows;
    if (pending === 0 && fresh === 6) break;
    if (i === 119) throw Error("Outbox or reporting backlog");
    await delay(250);
  }
  await c.execute("set transaction read only");
  const results = [];
  for (const { id, occurrence, mode, events, empty } of trace) {
    const holds = (
      await c.execute(
        `select h.occurrence,h.state,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id=:id order by h.state`,
        { id },
      )
    ).rows;
    assert.equal(holds.length, 2);
    assert.deepEqual(holds[0].slice(1), ["released", "released", 0]);
    assert.deepEqual(holds[1], [occurrence, "spent", "spent", 20000]);
    const plays = (
      await c.execute(
        `select event_id,event_type,at_ms,media_ms,frames,verdict,playback_mode from ad_playback_event where occurrence=:occ order by event_type`,
        { occ: occurrence },
      )
    ).rows;
    const expected = [
      ...new Map(
        events.map((e) => [
          e.id,
          [e.id, e.type, e.atMs, e.mediaMs, e.frames, "accepted", mode],
        ]),
      ).values(),
    ].sort((a, b) => a[1].localeCompare(b[1]));
    assert.deepEqual(plays, expected);
    const [[n]] = (
      await c.execute(
        `select count(*) from ad_choice a join json_table(:payload,'$[*]' columns(occ varchar2(36) path '$')) j on j.occ=a.occurrence where json_value(a.outcome,'$.fill')='false'`,
        { payload: JSON.stringify(empty) },
      )
    ).rows;
    assert.equal(n, 20);
    results.push({ id, holds, plays, pausedRejections: n });
  }
  const [[debit]] = (
    await c.execute("select sum(debit_micros) from ad_settlement")
  ).rows;
  assert.equal(debit, 120000);
  if (phase === "after")
    assert.deepEqual(
      results,
      JSON.parse(readFileSync(dir + "/ledger-before.json")),
    );
  writeFileSync(dir + "/ledger-" + phase + ".json", JSON.stringify(results));
  console.log(
    "Oracle",
    phase,
    results.length,
    "campaigns",
    debit,
    "micro-PLN, 120 paused rejections",
  );
} finally {
  await c.close();
}
