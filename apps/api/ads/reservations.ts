import { missingObjects } from "./bootstrap.js";
import { lockedTime, oracleMillis } from "./clock.js";
import { pacing } from "./pacing.js";
import { ConflictException } from "@nestjs/common";
import db from "oracledb";
import type { House } from "../../../packages/contracts/house.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";
import { rank } from "./rank.js";

const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const businessDay = (ms: number) => calendar.format(ms);
export async function migrateHolds(c: db.Connection) {
  const create = await missingObjects(c);
  await create(`create table if not exists ad_curve(
campaign_id varchar2(36),version number not null,origin_ms number(16) not null,baseline number(15) not null,
primary key(campaign_id,version),foreign key(campaign_id,version) references house_revision(campaign_id,version))`);
  await create(`create table if not exists ad_hold(
occurrence varchar2(36) primary key references ad_choice(occurrence),
campaign_id varchar2(36) not null,version number not null,
foreign key(campaign_id,version) references house_revision(campaign_id,version),
micros number(15) not null check(micros>0),day_key varchar2(10) not null,
session_id varchar2(36),created_ms number(16) not null,expires_ms number(16) not null,
state varchar2(10) default 'held' not null check(state in ('held','spent','released')))`);
  await create(
    "create index if not exists ad_hold_balance on ad_hold(campaign_id,state,expires_ms)",
  );
  await create(
    "create index if not exists ad_hold_contacts on ad_hold(session_id,campaign_id,created_ms)",
  );
  await create(
    `create table if not exists ad_outbox(occurrence varchar2(36) primary key references ad_hold(occurrence),event_type varchar2(32) not null,created_ms number(16) not null)`,
  );
}
const held = "a.state='held' and a.expires_ms>:stamp";
const active = "(a.state='spent' or (a.state='held' and a.expires_ms>:stamp))";
export async function balance(c: db.Connection, id: string, now: number) {
  const row = (
    await c.execute<[number, number]>(
      `select nvl((select spent_micros from ad_balance where campaign_id=:id),0)+pending.total,
 nvl((select spent_micros from ad_daily where campaign_id=:id and day_key=:today),0)+pending.today_total
 from (select nvl(sum(a.micros),0) total,
 nvl(sum(case when a.day_key=:today then a.micros else 0 end),0) today_total
 from ad_hold a where a.campaign_id=:id and ${held}) pending`,
      { id, today: businessDay(now), stamp: now },
    )
  ).rows?.[0];
  if (!row) throw Error("Missing campaign balance");
  const [spent, daily] = row;
  return { spent, daily };
}
async function databaseTime(c: db.Connection) {
  const stamp = (await c.execute<[number]>(`select ${oracleMillis} from dual`))
    .rows?.[0][0];
  if (stamp === undefined) throw Error("Missing database time");
  return stamp;
}
export async function checkLimits(c: db.Connection, next: House) {
  const { spent, daily } = await balance(c, next.id, await databaseTime(c));
  if (next.budget < spent || next.daily < daily)
    throw new ConflictException("Limit poniżej wykorzystania");
}
export async function beginCurve(c: db.Connection, next: House) {
  const now = await databaseTime(c);
  const { spent } = await balance(c, next.id, now);
  await c.execute(
    "insert into ad_curve(campaign_id,version,origin_ms,baseline) values (:id,:v,:origin,:baseline)",
    {
      id: next.id,
      v: next.version,
      origin: Math.max(now, Date.parse(next.start)),
      baseline: spent,
    },
  );
}
async function candidates(
  c: db.Connection,
  context: BreakContext,
  now: number,
) {
  const rows =
    (
      await c.execute<
        [string, number, number, number, number | null, number | null]
      >(
        `with eligible as (
 select /*+ index(h house_head_version) */ h.id,h.version,r.payload from house_campaign h join house_revision r on r.campaign_id=h.id and r.version=h.version
 where json_value(r.payload,'$.status')='running'
 order by h.id fetch first 501 rows only
 ), totals as (
 select /*+ leading(e a) use_nl(a) index(a ad_hold_balance) */ a.campaign_id,sum(a.micros) used_total,
 sum(case when a.day_key=:today then a.micros else 0 end) used_day
 from ad_hold a join eligible e on e.id=a.campaign_id where ${held} group by a.campaign_id)
 select e.payload,nvl(t.used_total,0)+nvl(l.spent_micros,0),nvl(t.used_day,0)+nvl(d.spent_micros,0),
 (select count(*) from ad_hold a where a.campaign_id=e.id and a.session_id=:sid
 and a.created_ms>:cutoff and ${active}),b.origin_ms,b.baseline
 from eligible e left join ad_curve b on b.campaign_id=e.id and b.version=e.version
 left join totals t on e.id=t.campaign_id
 left join ad_balance l on l.campaign_id=e.id
 left join ad_daily d on d.campaign_id=e.id and d.day_key=:today`,
        {
          today: businessDay(now),
          sid: context.session,
          cutoff: now - 86400000,
          stamp: now,
        },
        { fetchInfo: { PAYLOAD: { type: db.STRING } }, fetchArraySize: 501 },
      )
    ).rows ?? [];
  return rows.map(
    ([payload, spent, dailySpent, contacts, origin, baseline]) => ({
      resumedAtMs: origin ?? undefined,
      spentAtResumeMicros: baseline ?? undefined,
      house: JSON.parse(payload) as House,
      spent,
      dailySpent,
      contacts,
    }),
  );
}
export async function choose(
  c: db.Connection,
  context: BreakContext,
): Promise<Outcome & { hold?: { micros: number; stamp: number } }> {
  // Reuse the savepoint round trip so preliminary eligibility also uses
  // Oracle time. A slow replica must not persist a false no-fill.
  const initial = await c.execute<{ stamp: number }>(
    `begin savepoint before_head; select ${oracleMillis} into :stamp from dual; end;`,
    { stamp: { dir: db.BIND_OUT, type: db.NUMBER } },
  );
  if (!initial.outBinds) throw Error("Missing database clock");
  let stamp = initial.outBinds.stamp;
  let list = await candidates(c, context, stamp);
  if (list.length > 500) return { result: { fill: false }, reason: "capacity" };
  let selected = rank(context, list, stamp);
  if (!selected.result.fill) return selected;
  // The same head serializes budget and contact changes. Never hold two heads.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!selected.result.fill) return selected;
    const id = selected.result.campaign;
    stamp = await lockedTime(c, id, 1);
    list = await candidates(c, context, stamp);
    if (list.length > 500)
      return { result: { fill: false }, reason: "capacity" };
    selected = rank(context, list, stamp);
    if (!selected.result.fill) return selected;
    if (selected.result.campaign === id) {
      const row = list.find((x) => x.house.id === id);
      if (!row) throw Error("Missing campaign");
      return { ...selected, hold: { micros: row.house.cpm * 10, stamp } };
    }
    await c.execute("rollback to before_head");
  }
  return { result: { fill: false }, reason: "contention" };
}
export async function reserve(
  c: db.Connection,
  context: BreakContext,
  choice: Awaited<ReturnType<typeof choose>>,
  fingerprint: string,
) {
  const { result, hold } = choice;
  if (!result.fill || !hold) throw Error("Missing priced decision");
  const { micros, stamp } = hold;
  await c.execute(
    `begin
    insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:occ,:fp,:outcome,:reason);
    insert into ad_hold(occurrence,campaign_id,version,micros,day_key,session_id,created_ms,expires_ms) values (:occ,:campaign,:v,:micros,:dayKey,:sid,:stamp,:expires);
    insert into ad_outbox(occurrence,event_type,created_ms) values (:occ,'reserved',:stamp);
    end;`,
    {
      occ: context.occurrence,
      fp: fingerprint,
      outcome: JSON.stringify(result),
      reason: choice.reason,
      campaign: result.campaign,
      v: result.version,
      micros,
      dayKey: businessDay(stamp),
      sid: context.session,
      stamp,
      expires: context.expires,
    },
  );
}

// One consistent snapshot for the local operator, including pending reservations.
export async function forecast(c: db.Connection, id: string, now = Date.now()) {
  const row = (
    await c.execute<[string, number, number, number]>(
      `select r.payload,b.origin_ms,b.baseline,
 nvl((select spent_micros from ad_balance where campaign_id=h.id),0)+
 (select nvl(sum(a.micros),0) from ad_hold a where a.campaign_id=h.id and ${held})
 from house_campaign h join house_revision r on h.id=r.campaign_id and h.version=r.version
 join ad_curve b on h.id=b.campaign_id and h.version=b.version where h.id=:id`,
      { id, stamp: now },
      { fetchInfo: { PAYLOAD: { type: db.STRING } } },
    )
  ).rows?.[0];
  if (!row) throw Error("No running even campaign curve");
  const [payload, resumedAtMs, spentAtResumeMicros, spentMicros] = row;
  const h: House = JSON.parse(payload);
  const { targetMicros, forecastMicros, underdelivery } = pacing({
    startMs: Date.parse(h.start),
    endMs: Date.parse(h.end),
    nowMs: now,
    budgetMicros: h.budget,
    spentMicros,
    costMicros: h.cpm * 10,
    resumedAtMs,
    spentAtResumeMicros,
  });
  return { targetMicros, spentMicros, forecastMicros, underdelivery };
}

export type FinalState = "spent" | "released";
export function finalizeHold(
  state: "held" | FinalState,
  target: FinalState,
  expires: number,
  now: number,
) {
  if (state === target) return "duplicate";
  if (state !== "held" || expires <= now) throw new ConflictException();
  return "apply";
}
