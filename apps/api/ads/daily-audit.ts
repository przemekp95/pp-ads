import { createHash, createHmac } from "node:crypto";
import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import db from "oracledb";
import { businessDay } from "./reservations.js";
import { rollupWindow } from "./rollups.js";

export function closeAfter(day: string) {
  let midnight: number;
  try {
    midnight = rollupWindow(day).endMs;
  } catch {
    throw new BadRequestException("Invalid day");
  }
  // Find the UTC instant where the Warsaw date first advances.
  let low = midnight - 86400000,
    high = midnight;
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (businessDay(mid) === day) low = mid;
    else high = mid;
  }
  return high + 48 * 3600000;
}
const metrics = [
  "fills",
  "holds",
  "charges",
  "frames",
  "starts",
  "q1",
  "q2",
  "q3",
  "clicks",
  "completions",
  "errors",
  "reviews",
  "expected",
  "debit",
  "unresolved",
  "discrepancies",
  "daily",
  "balance",
] as const;
type Totals = { playback: string } & Record<(typeof metrics)[number], number>;
export function dailyExport(
  campaign: string,
  day: string,
  rows: Totals[],
  key = process.env.REPORT_SIGNING_KEY,
) {
  const eligibleAt = closeAfter(day);
  if (!key || !/^[a-f0-9]{64}$/.test(key))
    throw new ServiceUnavailableException("Missing reporting key");
  if (!rows.length) throw new NotFoundException();
  const lines = [["campaign", "day", "mode", ...metrics].join(",")];
  let debit = 0,
    reconciled = true;
  for (const row of rows) {
    if (
      !["csai", "ssai", "unknown"].includes(row.playback) ||
      !metrics.every((k) => Number.isSafeInteger(row[k]))
    )
      throw Error("Invalid daily aggregate");
    lines.push(
      [campaign, day, row.playback, ...metrics.map((k) => row[k])].join(","),
    );
    debit += row.debit;
    reconciled &&=
      row.discrepancies === 0 &&
      row.unresolved === 0 &&
      row.reviews === 0 &&
      row.expected === row.debit &&
      row.charges === row.frames &&
      row.holds === row.fills;
  }
  const csv = lines.join("\r\n") + "\r\n";
  return {
    campaign,
    day,
    eligibleAt,
    debit,
    balance: rows[0].balance,
    reconciled: reconciled && debit === rows[0].daily,
    csv,
    sha256: createHash("sha256").update(csv).digest("hex"),
    signature: createHmac("sha256", key).update(csv).digest("hex"),
  };
}

// A single SCN. Collapse playback to one row per occurrence before adding money.
export async function readDaily(
  c: db.Connection,
  campaign: string,
  tenant: string,
  day: string,
) {
  closeAfter(day);
  const counts = Object.entries({
    "first-frame": "frames",
    start: "starts",
    q1: "q1",
    q2: "q2",
    q3: "q3",
    click: "clicks",
    complete: "completions",
    error: "errors",
  });
  const { rows } = await c.execute<Totals>(
    `with target as (
 select c.id,r.budget-nvl(b.debit_micros,0) available,nvl(d.spent_micros,0) daily_total,
 case when nvl(b.mismatches,0)=0 and nvl(b.spent_micros,0)=nvl(b.debit_micros,0)
 and nvl(b.debit_micros,0)=(select nvl(sum(s.debit_micros),0) from ad_hold h
 join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id=c.id)
 then 0 else 1 end balance_error
 from house_campaign c join house_revision r on r.campaign_id=c.id and r.version=c.version
 left join ad_balance b on b.campaign_id=c.id
 left join ad_daily d on d.campaign_id=c.id and d.day_key=:dayKey
 where c.id=:campaign and c.tenant_id=:tenant
 ), holds as (
 select h.* from ad_hold h join target t on t.id=h.campaign_id where h.day_key=:dayKey
 ), events as (
 select e.occurrence,min(case when verdict='accepted' then playback_mode end) play_mode,
 count(distinct case when verdict='accepted' then playback_mode end) mode_count,
 count(case when verdict='review' then 1 end) reviews,
 ${counts.map(([event, key]) => `count(case when verdict='accepted' and event_type='${event}' then 1 end) ${key}`).join(",")}
 from ad_playback_event e join holds h on h.occurrence=e.occurrence group by e.occurrence
 )
 select nvl(e.play_mode,'unknown') "playback",
 count(case when json_value(a.outcome,'$.campaign')=t.id then 1 end) "fills",
 count(h.occurrence) "holds",count(case when h.state='spent' then 1 end) "charges",
 ${counts.map(([, key]) => `sum(nvl(e.${key},0)) "${key}"`).join(",")},
 sum(nvl(e.reviews,0)) "reviews",
 sum(case when h.state='spent' then h.micros else 0 end) "expected",
 sum(nvl(s.debit_micros,0)) "debit",
 count(case when h.state='held' then 1 end) "unresolved",
 count(case when e.mode_count>1 or
 nvl(e.frames,0)<>case when h.state='spent' then 1 else 0 end or
 (h.state in ('spent','released') and (s.result_state is null or s.result_state<>h.state or
 s.debit_micros<>case when h.state='spent' then h.micros else 0 end)) then 1 end)+max(t.balance_error) "discrepancies",
 max(t.daily_total) "daily",max(t.available) "balance"
 from target t left join holds h on h.campaign_id=t.id
 left join ad_choice a on a.occurrence=h.occurrence
 left join ad_settlement s on s.occurrence=h.occurrence
 left join events e on e.occurrence=h.occurrence
 group by nvl(e.play_mode,'unknown') order by 1`,
    { campaign, tenant, dayKey: day },
    { outFormat: db.OUT_FORMAT_OBJECT },
  );
  return dailyExport(campaign, day, rows ?? []);
}
