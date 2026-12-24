import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateEvents } from "../apps/api/ads/events.ts";

test("outbox ownership and receipts stay consistent after an upgrade and retries", async () => {
  const close = await isolatedOracle();
  try {
    const c = await db.getConnection();
    try {
      const run = (s) => c.execute(s);
      await run(
        "create table house_campaign(id varchar2(36) primary key,tenant_id varchar2(64) not null)",
      );
      await run(
        "create table ad_hold(occurrence varchar2(36) primary key,campaign_id varchar2(36) not null)",
      );
      await run("insert into house_campaign values ('c','owner')");
      await run("insert into house_campaign values ('d','other')");
      await run("insert into ad_hold values ('h','c')");
      await migrateEvents(c);
      await migrateEvents(c);
      const insert =
        "insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms) values ('e','owner','c','h','AdReserved',0)";
      await assert.rejects(run(insert.replace("'owner'", "'other'")), {
        errorNum: 2291,
      });
      await assert.rejects(run(insert.replace("'owner','c'", "'other','d'")), {
        errorNum: 2291,
      });
      await run(insert);
      const receipt =
        "insert into ad_event_receipt values ('e','owner','c','AdReserved',0)";
      await assert.rejects(run(receipt.replace("AdReserved", "Wrong")), {
        errorNum: 2291,
      });
      await run(receipt);
      await c.commit();
    } finally {
      await c.close();
    }
  } finally {
    await close();
  }
});
