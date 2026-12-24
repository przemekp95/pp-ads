import db from "oracledb";
import type { House } from "../../../packages/contracts/house.js";
import { housePayload, revisionBinds } from "./house-row.js";

const columns = {
  name: "varchar2(80 char)",
  publisher: "varchar2(80 char)",
  placement: "varchar2(80 char)",
  category: "varchar2(80 char)",
  content: "varchar2(80 char)",
  url: "varchar2(80 char)",
  actor_id: "varchar2(4000)",
  status: "varchar2(8)",
  pace: "varchar2(4)",
  start_ms: "number",
  end_ms: "number",
  updated_ms: "number",
  priority: "number",
  cap: "number",
  cpm: "number",
  budget: "number",
  daily: "number",
};
const names = Object.keys(columns);
function definitions(required: boolean) {
  return Object.entries(columns)
    .map(([name, type]) => `${name} ${type}${required ? " not null" : ""}`)
    .join(",\n");
}

const rules = `constraint house_revision_values check (
 status in ('draft','approved','running','paused','ended') and (status='draft' or spot_id is not null)
 and pace in ('fast','even') and start_ms<end_ms
 and priority between 1 and 100 and cap between 1 and 100
 and cpm between 1 and 1000000 and daily between cpm*10 and budget and budget<=10000000000
 and priority=trunc(priority) and cap=trunc(cap) and cpm=trunc(cpm)
 and daily=trunc(daily) and budget=trunc(budget)
 and start_ms=trunc(start_ms) and end_ms=trunc(end_ms) and updated_ms=trunc(updated_ms)
 and version>=1 and version=trunc(version))`;

export const revisionDDL = `create table if not exists house_revision (
 campaign_id varchar2(36) references house_campaign(id),
 version number not null,
 spot_id varchar2(36) references house_spot(id),
 ${definitions(true)}, ${rules},
 primary key (campaign_id,version))`;

// Offline upgrade. Leave the old documents in place until the complete
// historical projection round-trips, including ownership, id, version and spot.
async function backfill(c: db.Connection) {
  await c.execute(`update house_campaign h set author_id=(
 select json_value(r.payload,'$.author' error on error) from house_revision r
 where r.campaign_id=h.id and r.version=h.version) where h.author_id is null`);
  const { resultSet } = await c.execute<[string, number, string]>(
    "select campaign_id,version,payload from house_revision",
    [],
    { resultSet: true, fetchInfo: { PAYLOAD: { type: db.STRING } } },
  );
  if (!resultSet) throw Error("Missing campaign cursor");
  try {
    for (;;) {
      const rows = await resultSet.getRows(200);
      if (!rows.length) break;
      await c.executeMany(
        `update house_revision set ${names.map((name) => `${name}=:${name}`).join(",")}
 where campaign_id=:campaign_id and version=:version`,
        rows.map(([campaign_id, version, payload]) => {
          const values: Record<string, unknown> = revisionBinds(
            JSON.parse(payload) as House,
          );
          return {
            campaign_id,
            version,
            ...Object.fromEntries(names.map((name) => [name, values[name]])),
          };
        }),
      );
    }
  } finally {
    await resultSet.close();
  }
  const mismatch =
    await c.execute(`select 1 from house_revision r join house_campaign h on h.id=r.campaign_id
 where not (r.payload is json with unique keys) or not json_equal(r.payload,${housePayload} error on error)
 fetch first 1 row only`);
  if (mismatch.rows?.length) throw Error("Inconsistent house revision payload");
}

export async function upgradeHouse(c: db.Connection) {
  const { rows } = await c.execute<
    [string, string]
  >(`select column_name,nullable from user_tab_columns
 where (table_name='HOUSE_CAMPAIGN' and column_name='AUTHOR_ID')
 or (table_name='HOUSE_REVISION' and column_name in ('PAYLOAD','START_MS'))`);
  const state = new Map(rows);
  if (state.has("PAYLOAD")) {
    if (!state.has("AUTHOR_ID"))
      await c.execute(
        "alter table house_campaign add author_id varchar2(4000)",
      );
    if (!state.has("START_MS"))
      await c.execute(`alter table house_revision add (${definitions(false)})`);
    await backfill(c);
    if (state.get("AUTHOR_ID") !== "N")
      await c.execute("alter table house_campaign modify author_id not null");
    if (state.get("START_MS") !== "N")
      await c.execute(
        `alter table house_revision modify (${names.map((name) => `${name} not null`).join(",")})`,
      );
  }
  const constraints = await c.execute<
    [string]
  >(`select constraint_name from user_constraints
 where constraint_name in ('HOUSE_REVISION_VALUES','HOUSE_CURRENT_REVISION')`);
  const existing = new Set(constraints.rows?.map(([name]) => name));
  if (state.has("PAYLOAD") && !existing.has("HOUSE_REVISION_VALUES"))
    await c.execute(`alter table house_revision add ${rules}`);
  if (!existing.has("HOUSE_CURRENT_REVISION"))
    await c.execute(`begin
 execute immediate 'alter table house_campaign add constraint house_current_revision foreign key (id,version) references house_revision(campaign_id,version) deferrable initially deferred';
 exception when others then if sqlcode not in (-2264,-2275) then raise; end if;
 end;`);
  if (state.has("PAYLOAD"))
    await c.execute("alter table house_revision drop column payload");
  return state.has("PAYLOAD");
}
