import assert from "node:assert/strict";

// Installed only in the disposable writer, after its reservation has finished.
export function blockReceipt(Connection, notify) {
  const commit = Connection.prototype.commit;
  Connection.prototype.commit = async function (...args) {
    await commit.apply(this, args);
    notify();
    await new Promise(() => {});
  };
}

export function verifyDebit(row) {
  assert.deepEqual(row, [1, 1, 1, 20000, 1, 1, 1, 1, 1, 1, 20000, 0]);
}
export async function inspect(c, frame) {
  const { rows } = await c.execute(
    `select
 (select count(*) from ad_hold where occurrence=:occ and state='spent' and micros=20000),
 (select count(*) from ad_settlement),
 (select count(*) from ad_settlement where occurrence=:occ and result_state='spent'),
 (select sum(debit_micros) from ad_settlement),
 (select count(*) from ad_playback_event),
 (select count(*) from ad_playback_event where occurrence=:occ and event_id=:eid and event_type='first-frame' and verdict='accepted'),
 (select count(*) from ad_outbox where occurrence=:occ and event_type='SettlementRecorded'),
 (select count(*) from ad_outbox where occurrence=:occ and event_type='AdImpressionConfirmed'),
 hold_count,matched_count,spent_micros,mismatches
 from ad_balance where campaign_id='proof' and settlement_count=1 and final_count=1 and spent_count=1 and debit_micros=20000`,
    { occ: frame.context.occurrence, eid: frame.event.id },
  );
  assert.equal(rows.length, 1);
  verifyDebit(rows[0]);
  return rows[0][3];
}
