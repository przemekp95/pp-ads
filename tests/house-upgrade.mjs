import assert from "node:assert/strict";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction } from "../apps/api/ads/db.ts";
import {
  migrateHouse,
  listHouse,
  getHouse,
} from "../apps/api/ads/house-store.ts";

const first = {
  id: "example",
  version: 1,
  spot: null,
  author: "owner",
  actor: "owner",
  updated: "2026-03-01T10:00:00.999Z",
  status: "draft",
  name: "Łódź",
  publisher: "PP",
  category: "test",
  content: "test",
  placement: "pre",
  start: "1900-01-01T00:00:00.001Z",
  end: "2099-12-31T23:59:59.999Z",
  priority: 2,
  cpm: 100,
  budget: 10000,
  daily: 2000,
  pace: "even",
  cap: 2,
  url: "https://pp.example/test",
};
const uploaded = {
  ...first,
  version: 2,
  spot: "clip",
  start: "0000-01-01T00:00:00.001Z",
};
const current = {
  ...uploaded,
  version: 3,
  status: "approved",
  actor: "reviewer",
};
const close = await isolatedOracle();
try {
  await transaction(async (c) => {
    await c.execute(
      "create table house_campaign(id varchar2(36) primary key, created_seq number generated always as identity unique,version number not null)",
    );
    await c.execute(
      "create table house_spot(id varchar2(36) primary key,video blob not null)",
    );
    await c.execute(
      "create table house_revision(campaign_id varchar2(36) references house_campaign(id),version number not null,spot_id varchar2(36) references house_spot(id),payload clob not null check(payload is json),primary key(campaign_id,version))",
    );
    await c.execute(
      "create index house_target_rank on house_revision(json_value(payload,'$.priority' returning number))",
    );
    await c.execute(
      "insert into house_campaign(id,version) values ('example',3)",
    );
    await c.execute("insert into house_spot values ('clip',empty_blob())");
    for (const h of [{ ...first, author: "different" }, uploaded, current])
      await c.execute(
        "insert into house_revision values ('example',:v,:spot,:p)",
        [h.version, h.spot, JSON.stringify(h)],
      );
  });
  await assert.rejects(migrateHouse(), /Inconsistent house revision payload/);
  await transaction(async (c) => {
    assert.deepEqual(
      (await c.execute("select author_id from house_campaign")).rows,
      [[null]],
    );
    assert.deepEqual(
      (await c.execute("select count(payload),count(cpm) from house_revision"))
        .rows,
      [[3, 0]],
    );
    await c.execute("update house_revision set payload=:body where version=1", [
      JSON.stringify(first),
    ]);
  });
  await migrateHouse();
  await transaction(async (c) => {
    const index = await c.execute(
      "select column_name from user_ind_columns where index_name='HOUSE_TARGET_RANK' order by column_position",
    );
    assert.deepEqual(
      index.rows.map(([name]) => name).join(","),
      "STATUS,PUBLISHER,CONTENT,CATEGORY,PLACEMENT,PRIORITY,BUDGET,START_MS,END_MS,CAMPAIGN_ID,VERSION",
    );
  });
  await migrateHouse();
  assert.deepEqual(await getHouse(first.id), current);
  assert.deepEqual(await listHouse(0, 20, first.id), [
    current,
    uploaded,
    first,
  ]);
  await assert.rejects(
    transaction((c) => c.execute("update house_campaign set author_id='b'")),
    /ORA-20042/,
  );
  await assert.rejects(
    transaction((c) => c.execute("update house_revision set cpm=101")),
    /ORA-20041/,
  );
  await assert.rejects(
    transaction((c) => c.execute("update house_campaign set version=5")),
    /ORA-02091/,
  );
} finally {
  await close();
}
