import { localPool } from "./pools.js";
import {
  draftHint,
  hintKey,
  lookupHint,
  discardHint,
  rememberHint,
} from "./candidate-hints.js";
import { housePayload } from "./house-row.js";
import { migrateEvents } from "./events.js";
import { missingObjects } from "./bootstrap.js";
import { type ChoiceDraft, lockedTime, oracleMillis } from "./clock.js";
import { pacing } from "./pacing.js";
import { setTimeout as sleep } from "node:timers/promises";
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import db from "oracledb";
import type { House } from "../../../packages/contracts/house.js";
import type {
  BreakContext,
  Outcome,
} from "../../../packages/contracts/break.js";
import {
  observeChoice,
  scanCandidates,
  type Recheck,
  type Row,
} from "./candidate-scan.js";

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
  await migrateEvents(c);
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
  cache: Recheck,
  topOnly = true,
): ReturnType<typeof scanCandidates> {
  const pool = localPool(context.session);
  const match = `from house_campaign h join house_revision r on r.campaign_id=h.id and r.version=h.version
 where r.status='running' and r.publisher=:publisher and r.content=:content
 and r.category=:category and r.placement=:placement ${pool === undefined ? "" : "and substr(h.id,-2)=:pool"}`;
  const eligible = topOnly
    ? `select pick.id,pick.version,rev.spot_id,rev.start_ms,rev.end_ms,rev.pace,rev.priority,rev.budget,rev.daily,rev.cpm,rev.cap,pick.peers,
 (select /*+ leading(r h) index_desc(r house_target_rank) use_nl(h) index(h house_head_version) */ r.budget
   ${match} and r.start_ms<=:instant and r.end_ms>:instant
   and r.priority=pick.priority and r.budget<pick.budget
   order by r.budget desc fetch first 1 row only) next_budget
 from (
   select probe.*,max(probe.pos) over () peers from (
     select hashed.*,rownum pos from (
       select tier.* from (
         select /*+ leading(r h) index_desc(r house_target_rank) use_nl(h) index(h house_head_version) */ h.id,h.version,r.priority,r.budget
         ${match}
         and r.start_ms<=:instant and r.end_ms>:instant
         order by r.priority desc,r.budget desc fetch first 1 row with ties
       ) tier order by standard_hash(:occ || tier.id,'SHA256')
     ) hashed where rownum<=9
   ) probe
 ) pick join house_revision rev on rev.campaign_id=pick.id and rev.version=pick.version where pick.pos<=8`
    : `select /*+ index(h house_head_version) */ h.id,h.version,r.spot_id,r.start_ms,r.end_ms,r.pace,r.priority,r.budget,r.daily,r.cpm,r.cap ${match}`;
  const { resultSet } = await c.execute<Row>(
    `with eligible as (${eligible}
 ), totals as (
 select /*+ leading(e a) use_nl(a) index(a ad_hold_balance) no_merge(e) */ a.campaign_id,sum(a.micros) used_total,
 sum(case when a.day_key=:today then a.micros else 0 end) used_day
 from ad_hold a join eligible e on e.id=a.campaign_id where ${held} group by a.campaign_id)
 select nvl(t.used_total,0)+nvl(l.spent_micros,0),nvl(t.used_day,0)+nvl(d.spent_micros,0),
 (select count(*) from ad_hold a where a.campaign_id=e.id and a.session_id=:sid
 and a.created_ms>:cutoff and ${active}),b.origin_ms,b.baseline,
 e.id,e.version,e.spot_id,e.start_ms,e.end_ms,e.pace,e.priority,e.budget,e.daily,e.cpm,e.cap${topOnly ? ",e.peers,e.next_budget" : ""}
 from eligible e left join ad_curve b on b.campaign_id=e.id and b.version=e.version
 left join totals t on e.id=t.campaign_id
 left join ad_balance l on l.campaign_id=e.id
 left join ad_daily d on d.campaign_id=e.id and d.day_key=:today`,
    {
      today: businessDay(now),
      ...(topOnly ? { instant: now, occ: context.occurrence } : {}),
      sid: context.session,
      ...(pool === undefined ? {} : { pool: String(pool).padStart(2, "0") }),
      cutoff: now - 86400000,
      stamp: now,
      publisher: context.publisher,
      content: context.content,
      category: context.category,
      placement: context.placement,
    },
    {
      resultSet: true,
      fetchArraySize: 256,
      prefetchRows: 64,
    },
  );
  if (!resultSet) throw Error("Missing campaign cursor");
  const selected = await scanCandidates(resultSet, context, now, cache);
  // Hash only the highest priority and budget tie. A ninth row signals
  // overflow. The next lower budget bounds the gap of all other peers.
  // Otherwise rerank a complete fresh snapshot, including rejected rows.
  if (
    topOnly &&
    (cache.needsFullScan ||
      (!selected.result.fill &&
        !["invalid_context", "incompatible_media"].includes(selected.reason)))
  )
    return candidates(c, context, now, cache, false);
  return selected;
}
export function choose(
  c: db.Connection,
  context: BreakContext,
  savedStamp?: number,
  fingerprint?: string,
) {
  return observeChoice(() => chooseLocked(c, context, savedStamp, fingerprint));
}
// An unhandled lock error rolls back the entire PL/SQL statement, including
// the draft. Retry only lock contention, never a hold, outbox write or commit.
// A successful lock always returns the current database time for revalidation.
async function lockCandidate(
  c: db.Connection,
  id: string,
  draft?: ChoiceDraft,
) {
  for (const delay of [0, 10, 25, 50, 100]) {
    if (delay) await sleep(delay);
    try {
      return await lockedTime(c, id, delay ? 0 : 1, draft);
    } catch (error) {
      if (![54, 30006].includes((error as db.DBError).errorNum ?? 0))
        throw error;
    }
  }
  throw new ServiceUnavailableException("Campaign temporarily busy");
}

async function chooseLocked(
  c: db.Connection,
  context: BreakContext,
  savedStamp?: number,
  fingerprint?: string,
): Promise<
  Outcome & {
    ownerId?: string;
    staged?: boolean;
    hold?: { micros: number; stamp: number };
  }
> {
  // Reuse the savepoint round trip so preliminary eligibility also uses
  // Oracle time. A slow replica must not persist a false no-fill.
  const initial =
    savedStamp !== undefined
      ? { outBinds: { stamp: savedStamp } }
      : await c.execute<{ stamp: number }>(
          `begin savepoint before_head; select ${oracleMillis} into :stamp from dual; end;`,
          { stamp: { dir: db.BIND_OUT, type: db.NUMBER } },
        );
  if (!initial.outBinds) throw Error("Missing database clock");
  let stamp = initial.outBinds.stamp;
  const cache: Recheck = {};
  const key = context.expires > stamp ? hintKey(context) : undefined;
  let predicted = key && lookupHint(key, stamp);
  let draft: Outcome | undefined =
    key && predicted ? draftHint(key, predicted) : undefined;
  if (fingerprint && !draft) predicted = undefined;
  let id = predicted;
  // A stale prediction must not consume any of the normal three attempts.
  for (let attempts = 0; attempts < 3;) {
    if (!id) {
      const initialChoice = await candidates(c, context, stamp, cache);
      if (!initialChoice.result.fill) return initialChoice;
      id = initialChoice.result.campaign;
      draft = initialChoice;
    }
    // Serialize by occurrence before the campaign. No commit until the
    // locked recheck, hold and outbox all succeed on this connection.
    let pending: ChoiceDraft | undefined;
    if (fingerprint !== undefined) {
      if (!draft?.result.fill || draft.result.campaign !== id)
        throw Error("Missing decision draft");
      pending = {
        occ: context.occurrence,
        fp: fingerprint,
        outcome: JSON.stringify(draft.result),
        reason: draft.reason,
      };
    }
    const staged = pending !== undefined;
    let ownerId: string;
    try {
      const head = predicted
        ? await lockedTime(c, id, 1, pending)
        : await lockCandidate(c, id, pending);
      stamp = head.stamp;
      ownerId = head.ownerId;
    } catch (error) {
      // A predicted row can disappear or be busy even when the real winner isn't.
      if (
        !predicted ||
        !key ||
        ![1403, 30006, 54].includes((error as db.DBError).errorNum ?? 0)
      )
        throw error;
      discardHint(key, id);
      await c.execute("rollback to before_head");
      stamp = await databaseTime(c);
      id = predicted = undefined;
      continue;
    }
    const selected = await candidates(c, context, stamp, cache);
    if (
      selected.result.fill &&
      selected.result.campaign === id &&
      (!staged ||
        (draft?.reason === selected.reason &&
          JSON.stringify(draft.result) === JSON.stringify(selected.result)))
    ) {
      if (key) rememberHint(key, id, stamp, selected);
      return staged ? { ...selected, staged, ownerId } : selected;
    }
    if (predicted && key) discardHint(key, id);
    else attempts++;
    if (!staged && !selected.result.fill) return selected;
    await c.execute("rollback to before_head");
    if (!selected.result.fill) return selected;
    draft = selected;
    predicted = undefined;
    id = selected.result.campaign;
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
    ${choice.staged ? "" : "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:occ,:fp,:outcome,:reason);"}
    insert into ad_hold(occurrence,campaign_id,version,micros,day_key,session_id,created_ms,expires_ms) values (:occ,:campaign,:v,:micros,:dayKey,:sid,:stamp,:expires);
    insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
      ${choice.ownerId ? "values ('AdReserved:'||:occ,:ownerId,:campaign,:occ,'AdReserved',:stamp)" : "select 'AdReserved:'||:occ,tenant_id,id,:occ,'AdReserved',:stamp from house_campaign where id=:campaign"};
    end;`,
    {
      occ: context.occurrence,
      ...(choice.ownerId ? { ownerId: choice.ownerId } : {}),
      ...(choice.staged
        ? {}
        : {
            fp: fingerprint,
            outcome: JSON.stringify(result),
            reason: choice.reason,
          }),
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
      `select ${housePayload} as payload,b.origin_ms,b.baseline,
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
