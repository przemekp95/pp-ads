import { createHmac, timingSafeEqual } from "node:crypto";
import type db from "oracledb";
import { lockedTime, oracleMillis } from "./clock.js";
import { readDaily, closeAfter } from "./daily-audit.js";

export function requireClose(day: string, now: number, reconciled: boolean) {
  if (!reconciled || !Number.isSafeInteger(now) || now < closeAfter(day))
    throw Error("Period is open or unreconciled");
}
type Correction = {
  campaign: string;
  day: string;
  occurrence: string;
  reason: string;
  debit: number;
};
export function approvedReversal(
  { campaign, day, occurrence, reason, debit }: Correction,
  signature: string,
  key: string,
) {
  if (
    !reason?.trim() ||
    reason.length > 256 ||
    !Number.isSafeInteger(debit) ||
    debit <= 0 ||
    !/^[a-f0-9]{64}$/.test(key) ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    throw Error("Invalid correction");
  const expected = createHmac("sha256", key)
    .update(JSON.stringify([campaign, day, occurrence, reason, debit]))
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    throw Error("Invalid approval");
  return -debit;
}

export async function provisionPeriods(c: db.Connection) {
  await c.execute(`create table if not exists ad_audit_progress(
 tenant_id varchar2(64) primary key, next_day_key varchar2(10) not null)`);
  await c.execute(`create table if not exists ad_closed_day(
 campaign_id varchar2(36) references house_campaign(id),day_key varchar2(10),closed_ms number(16) not null,
 debit_micros number(15) not null, snapshot_csv varchar2(4000) not null,checksum_hex varchar2(64) not null,signature_hex varchar2(64) not null,
 primary key(campaign_id,day_key))`);
  await c.execute(`create table if not exists ad_counter_entry(
 occurrence varchar2(36) primary key references ad_settlement(occurrence),
 campaign_id varchar2(36) not null,day_key varchar2(10) not null,
 reason varchar2(256 char) not null,amount number(15) not null check(amount<0),
 approval_hex varchar2(64) not null,recorded_ms number(16) not null,
 foreign key(campaign_id,day_key) references ad_closed_day(campaign_id,day_key))`);
  for (const table of ["ad_closed_day", "ad_counter_entry"])
    await c.execute(`create trigger if not exists ${table}_immutable before update or delete on ${table}
 begin raise_application_error(-20133,'Append only'); end;`);
}

export async function closeDay(
  c: db.Connection,
  campaign: string,
  day: string,
) {
  const { ownerId } = await lockedTime(c, campaign, 2);
  if (ownerId !== "pp-solutions") throw Error("Missing campaign");
  const report = await readDaily(c, campaign, "pp-solutions", day);
  const now = (await c.execute<[number]>(`select ${oracleMillis} from dual`))
    .rows?.[0][0];
  requireClose(day, now ?? NaN, report.reconciled);
  await c.execute(
    `insert into ad_closed_day(campaign_id,day_key,closed_ms,debit_micros,snapshot_csv,checksum_hex,signature_hex)
 values(:campaign,:dayKey,:stamp,:debit,:csv,:digest,:signature)`,
    {
      campaign,
      dayKey: day,
      stamp: now!,
      debit: report.debit,
      csv: report.csv,
      digest: report.sha256,
      signature: report.signature,
    },
  );
  return report.sha256;
}

export async function reverseClosed(
  c: db.Connection,
  request: Correction,
  signature: string,
  key: string,
) {
  const amount = approvedReversal(request, signature, key);
  const { campaign, day, occurrence, reason, debit } = request;
  const result = await c.execute(
    `insert into ad_counter_entry(occurrence,campaign_id,day_key,reason,amount,approval_hex,recorded_ms)
 select h.occurrence,h.campaign_id,h.day_key,:reason,:amount,:approval,${oracleMillis}
 from ad_hold h join ad_settlement s on s.occurrence=h.occurrence
 join house_campaign t on t.id=h.campaign_id
 where h.occurrence=:occ and h.campaign_id=:campaign and h.day_key=:dayKey and t.tenant_id='pp-solutions'
 and s.result_state='spent' and s.debit_micros=:debit`,
    {
      campaign,
      dayKey: day,
      occ: occurrence,
      reason,
      amount,
      approval: signature,
      debit,
    },
  );
  if (result.rowsAffected !== 1) throw Error("Missing original debit");
  return amount;
}

// The official close never reads a newer campaign budget or a live balance.
export async function closedStatement(
  c: db.Connection,
  campaign: string,
  day: string,
) {
  const row = (
    await c.execute<[number, string, string, string, number, number]>(
      `select p.closed_ms,p.snapshot_csv,p.checksum_hex,p.signature_hex,p.debit_micros,
 (select nvl(sum(e.amount),0) from ad_counter_entry e where e.campaign_id=p.campaign_id and e.day_key=p.day_key)
 from ad_closed_day p join house_campaign t on t.id=p.campaign_id
 where p.campaign_id=:campaign and p.day_key=:dayKey and t.tenant_id='pp-solutions'`,
      { campaign, dayKey: day },
    )
  ).rows?.[0];
  if (!row) throw Error("Period is open");
  const [closedAt, csv, sha256, signature, debit, corrections] = row;
  return {
    campaign,
    day,
    closedAt,
    csv,
    sha256,
    signature,
    debit,
    corrections,
    net: debit + corrections,
  };
}
