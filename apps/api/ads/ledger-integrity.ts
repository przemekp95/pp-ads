import type db from "oracledb";
import { missingObjects } from "./bootstrap.js";

// Outcome is the original API response for signed replays. The price and
// Warsaw day belong to that occurrence, even after the campaign is revised.
const empty = `json_equal(a.outcome,'{"fill":false}')`;
function matches(h: string) {
  return `r.spot_id is not null and ${h}.micros=10*r.cpm and ${h}.created_ms<${h}.expires_ms
 and ${h}.day_key=to_char((from_tz(timestamp '1970-01-01 00:00:00','UTC')
 + numtodsinterval(${h}.created_ms/1000,'SECOND')) at time zone 'Europe/Warsaw','YYYY-MM-DD')
 and json_equal(a.outcome,json_object('fill' value 'true' format json,'campaign' value r.campaign_id,
 'version' value r.version,'spot' value r.spot_id))`;
}

const holdGuard = `create trigger if not exists ad_hold_guard
before insert or update on ad_hold for each row
declare ok number;
begin
 if updating then
   if :old.state<>'held' or updating('OCCURRENCE') or updating('CAMPAIGN_ID') or updating('VERSION')
   or updating('CREATED_MS') or updating('EXPIRES_MS') or updating('DAY_KEY') or updating('MICROS') or updating('SESSION_ID')
   then raise_application_error(-20061,'Immutable reservation'); end if;
 else
   select /*+ index(a ad_choice_verify) */ count(*) into ok from ad_choice a join house_revision r
   on r.campaign_id=:new.campaign_id and r.version=:new.version
   where a.occurrence=:new.occurrence and a.pre_ledger=0 and ${matches(":new")};
   if ok<>1 then raise_application_error(-20061,'Invalid reservation'); end if;
 end if;
end;`;

const settlementGuard = `create trigger if not exists ad_settlement_guard
before insert or update on ad_settlement for each row
declare ok number;
begin
 if updating then raise_application_error(-20062,'Immutable settlement'); end if;
 select /*+ index(h ad_hold_verify) */ 1 into ok from ad_hold h where h.occurrence=:new.occurrence
 and state=:new.result_state and :new.debit_micros=case state when 'spent' then micros else 0 end;
exception when no_data_found then raise_application_error(-20062,'Invalid settlement');
end;`;

// Reverse FKs close both gaps at commit while allowing choice → hold and
// final hold → settlement in two statements. Virtual keys cover legacy rows.
const guards = [
  [
    "ad_choice",
    "fill_ref",
    `case when pre_ledger=0 and json_value(outcome,'$.fill')='true' then occurrence end`,
    "ad_hold",
  ],
  [
    "ad_hold",
    "final_ref",
    "case when state<>'held' then occurrence end",
    "ad_settlement",
  ],
] as const;

export async function enforceLedger(c: db.Connection, ledgerStart?: Date) {
  const metadata = await c.execute<
    [string]
  >(`select column_name from user_tab_cols where
 (table_name='AD_HOLD' and column_name='FINAL_REF') or (table_name='AD_CHOICE' and column_name in ('FILL_REF','PRE_LEDGER'))
 union all select constraint_name from user_constraints where constraint_name in
 ('AD_FILL_REF','AD_FINAL_REF','AD_CHOICE_SHAPE') and status='ENABLED' and validated='VALIDATED'`);
  const keys = new Set(metadata.rows?.map(([key]) => key.toLowerCase()));
  if (keys.size !== 6) {
    await prepareLegacyChoices(c, keys, ledgerStart);
    await validateLedgerHistory(c);
    await addLedgerConstraints(c, keys);
  }
  await ensureLedgerGuards(c);
}

async function prepareLegacyChoices(
  c: db.Connection,
  keys: ReadonlySet<string>,
  ledgerStart?: Date,
) {
  if (!keys.has("pre_ledger"))
    await c.execute(
      "alter table ad_choice add (pre_ledger number(1) invisible default 0 not null check(pre_ledger in (0,1)))",
    );
  // Only an offline upgrade may pass the independently verified start of
  // accounting. Never infer it from the first remaining hold or import time.
  if (ledgerStart && !keys.has("fill_ref")) {
    if (!(ledgerStart.getTime() < Date.now()))
      throw Error("Invalid ledger start");
    await c.execute(
      `update ad_choice a set pre_ledger=1
 where created_at < to_timestamp_tz(:startUtc,'YYYY-MM-DD"T"HH24:MI:SS.FF3TZH:TZM')
 and reason='selected' and pre_ledger=0
 and not exists(select 1 from ad_hold h where h.occurrence=a.occurrence)
 and exists(select 1 from house_revision r
 where r.campaign_id=json_value(a.outcome,'$.campaign')
 and r.version=json_value(a.outcome,'$.version' returning number)
 and r.spot_id is not null and json_equal(a.outcome,json_object('fill' value 'true' format json,
 'campaign' value r.campaign_id,'version' value r.version,'spot' value r.spot_id)))`,
      { startUtc: ledgerStart.toISOString().replace("Z", "+00:00") },
    );
  }
}

async function validateLedgerHistory(c: db.Connection) {
  const invalid =
    await c.execute(`select 1 from ad_choice a left join ad_hold h on a.occurrence=h.occurrence
 left join house_revision r on r.campaign_id=h.campaign_id and r.version=h.version
 left join ad_settlement s on s.occurrence=h.occurrence
 where case when a.outcome is json strict with unique keys and
 ((h.occurrence is null and (${empty} or a.pre_ledger=1)) or
 (${matches("h")} and ((h.state='held' and s.occurrence is null) or
 (s.result_state=h.state and s.debit_micros=case h.state when 'spent' then h.micros else 0 end)))) then 1 else 0 end=0
 fetch first 1 row only`);
  if (invalid.rows?.length) throw Error("Inconsistent ledger history");
}

async function addLedgerConstraints(
  c: db.Connection,
  keys: ReadonlySet<string>,
) {
  if (!keys.has("ad_choice_shape"))
    await c.execute(`alter table ad_choice add constraint ad_choice_shape check
 (outcome is json strict with unique keys and (json_equal(outcome,'{"fill":false}') or nvl(json_value(outcome,'$.fill'),'missing')='true'))`);
  for (const [table, column, expression, parent] of guards) {
    if (!keys.has(column))
      await c.execute(
        `alter table ${table} add (${column} invisible generated always as (${expression}) virtual)`,
      );
    if (!keys.has(`ad_${column}`))
      await c.execute(
        `alter table ${table} add constraint ad_${column} foreign key (${column}) references ${parent}(occurrence) deferrable initially deferred`,
      );
  }
}

// Match only the shipped pre-index definition. USER_SOURCE retains
// IF NOT EXISTS on fresh installs but omits it after CREATE OR REPLACE.
const legacySettlementGuard = `trigger ad_settlement_guard
before insert or update on ad_settlement for each row
declare ok number;
begin
 if updating then raise_application_error(-20062,'Immutable settlement'); end if;
 select count(*) into ok from ad_hold where occurrence=:new.occurrence
 and state=:new.result_state and :new.debit_micros=case state when 'spent' then micros else 0 end;
 if ok<>1 then raise_application_error(-20062,'Invalid settlement'); end if;
end;`;

const legacyHoldGuard = holdGuard
  .replace("create trigger if not exists", "trigger")
  .replace("/*+ index(a ad_choice_verify) */ ", "");

async function upgradeGuard(
  c: db.Connection,
  table: "AD_HOLD" | "AD_SETTLEMENT",
  previous: string,
  replacement: string,
) {
  const { rows } = await c.execute<[string]>(
    `select s.text from user_source s
 join user_triggers t on t.trigger_name=s.name
 where s.name=:guard and s.type='TRIGGER'
 and t.table_name=:targetTable and t.status='ENABLED'
 order by s.line`,
    { guard: table + "_GUARD", targetTable: table },
  );
  const source = rows
    ?.map(([line]) => line)
    .join("")
    .replaceAll("\r\n", "\n")
    .trim()
    .replace(/^trigger if not exists /i, "trigger ");
  if (source === previous)
    await c.execute(
      replacement.replace(
        "create trigger if not exists",
        "create or replace trigger",
      ),
    );
}

async function ensureLedgerGuards(c: db.Connection) {
  const create = await missingObjects(c);
  await create(
    "create index if not exists ad_choice_verify on ad_choice(occurrence,pre_ledger,outcome) initrans 16 pctfree 20",
  );
  await create(holdGuard);
  await upgradeGuard(c, "AD_HOLD", legacyHoldGuard, holdGuard);
  await create(
    "create index if not exists ad_hold_verify on ad_hold(occurrence,state,micros) initrans 16 pctfree 20",
  );
  await create(settlementGuard);
  await upgradeGuard(
    c,
    "AD_SETTLEMENT",
    legacySettlementGuard,
    settlementGuard,
  );
  await create(`create trigger if not exists ad_choice_guard before insert or update on ad_choice for each row
begin if updating or :new.pre_ledger<>0 then raise_application_error(-20063,'Immutable choice'); end if; end;`);
  const check =
    await c.execute(`select 1 from user_triggers t join user_objects o on o.object_name=t.trigger_name
 where t.trigger_name in ('AD_HOLD_GUARD','AD_SETTLEMENT_GUARD','AD_CHOICE_GUARD')
 and o.object_type='TRIGGER' and o.status='VALID' and t.status='ENABLED'`);
  if (check.rows?.length !== 3)
    throw Error(
      "Ledger guards unavailable " +
        JSON.stringify(
          (
            await c.execute(
              "select name,line,text from user_errors where name in ('AD_HOLD_GUARD','AD_SETTLEMENT_GUARD','AD_CHOICE_GUARD')",
            )
          ).rows,
        ),
    );
}
