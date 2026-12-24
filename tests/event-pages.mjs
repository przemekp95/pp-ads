import { seedCampaign } from "./ads-fixture.mjs";
import assert from "node:assert/strict";
import { mock } from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateHouse, migrateDecisions } from "../dist/apps/api/ads/index.js";
import { readEvents, readHistory } from "../dist/apps/api/ads/event-panel.js";

const close = await isolatedOracle();
try {
  await migrateHouse();
  await migrateDecisions();
  const c = await db.getConnection();
  try {
    await seedCampaign(c, "pages");
    await c.commit();
    const tenant = "pp-solutions";
    const single = async (work) => {
      const spy = mock.method(c, "execute");
      try {
        const start = performance.now();
        const page = await work();
        assert.equal(spy.mock.callCount(), 1);
        const sql = spy.mock.calls[0].arguments[0];
        assert.doesNotMatch(sql, /\boffset\b/i);
        console.log(
          "Event page",
          page.items.length,
          "rows",
          "statements",
          spy.mock.callCount(),
          "ms",
          performance.now() - start,
          "bytes",
          Buffer.byteLength(JSON.stringify(page)),
        );
        return page;
      } finally {
        spy.mock.restore();
      }
    };
    const seed = async (count) =>
      c.execute(
        `insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms) select 'page:'||to_char(level,'FM000'),'pp-solutions','pages','CampaignPaused',case when level<3 then 99 else 100 end from dual connect by level<=:n`,
        { n: count },
      );
    await seed(1);
    assert.equal(
      (await single(() => readEvents(c, tenant, 0, "pending"))).items.length,
      1,
    );
    await c.execute("delete from ad_outbox where campaign_id='pages'");
    await seed(23);
    const first = await single(() => readEvents(c, tenant, 0, "pending"));
    assert.equal(first.more, true);
    const last = first.items.at(-1);
    await c.execute(
      "insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms) values ('page:999','pp-solutions','pages','CampaignPaused',101)",
    );
    const cursor = `${last.created}:${last.id}`;
    const next = await single(() =>
      readEvents(c, tenant, 0, "pending", cursor),
    );
    assert.deepEqual(
      next.items.map((x) => x.id),
      ["page:003", "page:002", "page:001"],
    );
    assert.equal(next.more, false);
    assert.equal(
      (await readEvents(c, "other", 0, "pending", cursor)).items.length,
      0,
    );
    assert.equal(
      (await readEvents(c, tenant, 0, "dead", cursor)).items.length,
      0,
    );
    await c.execute(
      "insert into ad_event_history(event_id,action,at_ms,attempt) select 'page:001','claimed',100,level from dual connect by level<=22",
    );
    const history = await single(() => readHistory(c, tenant, "page:001", 0));
    const seq = history.items.at(-1).seq;
    const tail = await single(() => readHistory(c, tenant, "page:001", 0, seq));
    assert.deepEqual(
      tail.items.map((x) => x.attempt),
      [2, 1],
    );
    assert.equal(
      (await readHistory(c, "other", "page:001", 0, seq)).items.length,
      0,
    );
    await assert.rejects(readEvents(c, tenant, 1, undefined, cursor), {
      status: 400,
    });
    await assert.rejects(readHistory(c, tenant, "page:001", 0, "1e2"), {
      status: 400,
    });
  } finally {
    await c.close();
  }
} finally {
  await close();
}
