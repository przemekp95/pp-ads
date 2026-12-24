import { pageWindow, sequenceCursor } from "./page-window.js";
import { revisionDDL, upgradeHouse } from "./house-schema.js";
import { housePayload, revisionInsert, revisionBinds } from "./house-row.js";
import { oracleMillis } from "./clock.js";
import { missingObjects } from "./bootstrap.js";
import { migrateFederation } from "./federation.js";
import { checkLimits, beginCurve } from "./reservations.js";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import db from "oracledb";
import type { Fields, House } from "../../../packages/contracts/house.js";
import { transaction } from "./db.js";

export async function migrateHouse() {
  await migrateFederation();
  await transaction(async (c) => {
    const create = await missingObjects(c);
    await create(`create table if not exists house_campaign (
 id varchar2(36) primary key,
 author_id varchar2(4000) not null,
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
    await create(revisionDDL);
    // Oracle drops payload-based indexes with the legacy column.
    const createRank = (await upgradeHouse(c))
      ? await missingObjects(c)
      : create;
    await createRank(`create index if not exists house_target_rank on house_revision(
      status,publisher,content,category,placement,priority,budget,start_ms,end_ms,campaign_id,version)`);
    await create(`create trigger if not exists house_revision_immutable
before update on house_revision
begin raise_application_error(-20041,'Immutable house revision'); end;`);
    await create(`create trigger if not exists house_author_immutable
before update of author_id on house_campaign
begin raise_application_error(-20042,'Immutable house author'); end;`);
  });
}

async function append(c: db.Connection, house: House) {
  await c.execute(revisionInsert, revisionBinds(house));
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
      "insert into house_campaign(id,version,tenant_id,author_id) values (:id,1,:tenant,:author)",
      {
        id,
        author: actor,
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
    `select ${housePayload} as payload from ${current} where h.id=:id and h.tenant_id=:tenant`,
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
  after?: string,
): Promise<House[]> {
  const window = pageWindow(offset, after);
  if (after) {
    if (historyId === undefined) {
      if (!/^[a-zA-Z0-9_-]{1,36}$/.test(after)) throw new BadRequestException();
    } else sequenceCursor(after);
  }
  return transaction(async (c) => {
    const page = {
      tenant,
      ...window.binds,
      ...(after ? { anchor: after } : {}),
      takeRows: Math.min(limit, 50),
    };
    const pagination = `${window.sql} fetch next :takeRows rows only`;
    const query =
      historyId === undefined
        ? `select ${housePayload} as payload from ${current} where h.tenant_id=:tenant
 ${after ? "and h.created_seq<(select created_seq from house_campaign where id=:anchor and tenant_id=:tenant)" : ""}
 order by h.created_seq desc${pagination}`
        : `select case when r.version is not null then ${housePayload} end as payload from house_campaign h outer apply (
select * from house_revision where campaign_id=h.id ${after ? "and version<to_number(:anchor)" : ""} order by version desc ${pagination}
) r where h.id=:id and h.tenant_id=:tenant order by r.version desc`;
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
