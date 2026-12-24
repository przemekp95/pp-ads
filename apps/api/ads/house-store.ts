import { oracleMillis } from "./clock.js";
import { missingObjects } from "./bootstrap.js";
import { migrateFederation } from "./federation.js";
import { checkLimits, beginCurve } from "./reservations.js";
import { randomUUID } from "node:crypto";
import { ConflictException, NotFoundException } from "@nestjs/common";
import db from "oracledb";
import type { Fields, House } from "../../../packages/contracts/house.js";
import { transaction } from "./db.js";

export async function migrateHouse() {
  await migrateFederation();
  await transaction(async (c) => {
    const create = await missingObjects(c);
    await create(`create table if not exists house_campaign (
 id varchar2(36) primary key,
 created_seq number generated always as identity unique,
 version number not null)`);
    // Existing campaigns belonged to the only pre-federation tenant.
    const column = await c.execute(
      "select 1 from user_tab_columns where table_name='HOUSE_CAMPAIGN' and column_name='TENANT_ID'",
    );
    if (!column.rows?.length)
      await c.execute(`begin
      execute immediate 'alter table house_campaign add tenant_id varchar2(64) default ''pp-solutions'' not null';
    exception when others then if sqlcode != -1430 then raise; end if;
    end;`);
    await create(
      "create index if not exists house_tenant_page on house_campaign(tenant_id,created_seq)",
    );
    // Cover candidate scans without reading the block locked for budget changes.
    await create(
      "create index if not exists house_head_version on house_campaign(id,version)",
    );
    await create(`create table if not exists house_spot (
 id varchar2(36) primary key, video blob not null)`);
    await create(`create table if not exists house_revision (
 campaign_id varchar2(36) references house_campaign(id),
 version number not null,
 spot_id varchar2(36) references house_spot(id),
 payload clob not null check (payload is json),
 primary key (campaign_id,version))`);
    await create(`create index if not exists house_target_rank on house_revision(
      json_value(payload,'$.status' returning varchar2(16)),
      json_value(payload,'$.publisher' returning varchar2(320)),
      json_value(payload,'$.content' returning varchar2(320)),
      json_value(payload,'$.category' returning varchar2(320)),
      json_value(payload,'$.placement' returning varchar2(320)),
      json_value(payload,'$.priority' returning number),json_value(payload,'$.budget' returning number),
      json_value(payload,'$.start' returning varchar2(24)),json_value(payload,'$.end' returning varchar2(24)),campaign_id,version)`);
  });
}

async function append(c: db.Connection, house: House) {
  await c.execute(
    `insert into house_revision(campaign_id,version,spot_id,payload)
values (:id,:v,:spot,:payload)`,
    {
      id: house.id,
      v: house.version,
      spot: house.spot,
      payload: { type: db.CLOB, val: JSON.stringify(house) },
    },
  );
  return house;
}

export async function createHouse(
  fields: Fields,
  actor: string,
  tenant = "pp-solutions",
): Promise<House> {
  return transaction(async (c) => {
    const id = randomUUID();
    await c.execute(
      "insert into house_campaign(id,version,tenant_id) values (:id,1,:tenant)",
      {
        id,
        tenant,
      },
    );
    return append(c, {
      ...fields,
      id,
      author: actor,
      actor,
      version: 1,
      spot: null,
      status: "draft",
      updated: new Date().toISOString(),
    });
  });
}

const current = `house_campaign h join house_revision r
on h.id=r.campaign_id and h.version=r.version`;
const options = { fetchInfo: { PAYLOAD: { type: db.STRING } } };

async function load(
  c: db.Connection,
  id: string,
  tenant: string,
): Promise<House> {
  const result = await c.execute<[string]>(
    `select r.payload from ${current} where h.id=:id and h.tenant_id=:tenant`,
    { id, tenant },
    options,
  );
  const row = result.rows?.[0];
  if (!row) throw new NotFoundException();
  return JSON.parse(row[0]);
}

export async function getHouse(
  id: string,
  tenant = "pp-solutions",
): Promise<House> {
  return transaction((c) => load(c, id, tenant));
}

export async function listHouse(
  offset: number,
  limit: number,
  historyId?: string,
  tenant = "pp-solutions",
): Promise<House[]> {
  return transaction(async (c) => {
    const page = { tenant, skipRows: offset, takeRows: Math.min(limit, 50) };
    const pagination = " offset :skipRows rows fetch next :takeRows rows only";
    const query =
      historyId === undefined
        ? `select r.payload from ${current} where h.tenant_id=:tenant order by h.created_seq desc` +
          pagination
        : `select p.payload from house_campaign h outer apply (
select payload,version from house_revision where campaign_id=h.id order by version desc ${pagination}
) p where h.id=:id and h.tenant_id=:tenant order by p.version desc`;
    const result = await c.execute<[string]>(
      query,
      historyId === undefined ? page : { ...page, id: historyId },
      options,
    );
    if (historyId !== undefined && !result.rows?.length)
      throw new NotFoundException();
    if (result.rows?.[0]?.[0] === null) return [];
    return (result.rows ?? []).map(([payload]) => JSON.parse(payload));
  });
}

export async function updateHouse(
  id: string,
  version: number,
  change: (current: House) => House,
  video?: Buffer,
  tenant = "pp-solutions",
): Promise<House> {
  return transaction(async (c) => {
    // Lock the head before reading the revision so a waiter sees the committed winner.
    const locked = await c.execute<[number]>(
      "select version from house_campaign where id=:id and tenant_id=:tenant for update",
      { id, tenant },
    );
    if (!locked.rows?.length) throw new NotFoundException();
    const previous = await load(c, id, tenant);
    if (previous.version !== version) throw new ConflictException();
    const next = change({ ...previous });
    if (
      next.id !== id ||
      next.version !== version + 1 ||
      next.author !== previous.author ||
      (video ? !next.spot : next.spot !== previous.spot)
    )
      throw new ConflictException();
    if (previous.budget !== next.budget || previous.daily !== next.daily)
      await checkLimits(c, next);
    if (video)
      await c.execute("insert into house_spot(id,video) values (:id,:video)", {
        id: next.spot,
        video: { type: db.BLOB, val: video },
      });
    await append(c, next);
    if (next.status === "running" && next.pace === "even")
      await beginCurve(c, next);
    await c.execute(
      "update house_campaign set version=:v where id=:id and tenant_id=:tenant",
      {
        tenant,
        id,
        v: next.version,
      },
    );
    if (previous.status === "running" && next.status === "paused")
      await c.execute(
        `insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms)
      select 'CampaignPaused:'||id||':'||version,tenant_id,id,'CampaignPaused',${oracleMillis}
      from house_campaign where id=:id`,
        { id },
      );
    return next;
  });
}

export async function readSpot(
  id: string,
  tenant = "pp-solutions",
): Promise<Buffer> {
  return transaction(async (c) => {
    const result = await c.execute<[Buffer]>(
      `select s.video from ${current} join house_spot s on r.spot_id=s.id where h.id=:id and h.tenant_id=:tenant`,
      { id, tenant },
      { fetchInfo: { VIDEO: { type: db.BUFFER } } },
    );
    const row = result.rows?.[0];
    if (!row) throw new NotFoundException();
    return row[0];
  });
}
