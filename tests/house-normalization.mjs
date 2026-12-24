import assert from "node:assert/strict";
import { mock, test } from "node:test";
import db from "oracledb";
import { createHouse } from "../apps/api/ads/house-store.ts";

const fields = {
  name: "Test",
  publisher: "PP",
  category: "test",
  content: "test",
  placement: "pre",
  start: "2030-01-01T00:00:00.001Z",
  end: "2031-02-01T00:00:00.001Z",
  priority: 2,
  cpm: 100,
  budget: 10000,
  daily: 2000,
  pace: "even",
  cap: 2,
  url: "https://pp.example/test",
};
test("campaign writes keep ownership on the header and typed values on the revision", async () => {
  const calls = [];
  const connection = mock.method(db, "getConnection", async () => ({
    execute: async (sql, binds) => calls.push({ sql, binds }),
    commit: async () => {},
    close: async () => {},
  }));
  try {
    const house = await createHouse(fields, "owner");
    const [head, revision] = calls;
    assert.match(head.sql, /author_id/i);
    assert.equal(head.binds.author, "owner");
    assert.doesNotMatch(revision.sql, /payload|author_id/i);
    assert.deepEqual(revision.binds, {
      campaign_id: house.id,
      version: 1,
      spot_id: null,
      name: "Test",
      publisher: "PP",
      category: "test",
      content: "test",
      placement: "pre",
      start_ms: Date.parse(fields.start),
      end_ms: Date.parse(fields.end),
      updated_ms: Date.parse(house.updated),
      actor_id: "owner",
      priority: 2,
      cpm: 100,
      budget: 10000,
      daily: 2000,
      pace: "even",
      cap: 2,
      url: fields.url,
      status: "draft",
    });
  } finally {
    connection.mock.restore();
  }
});
test("fresh bootstrap enforces the current version and has no payload column", async () => {
  const { migrateHouse } = await import("../apps/api/ads/house-store.ts");
  const calls = [];
  const connection = mock.method(db, "getConnection", async () => ({
    execute: async (sql) => {
      calls.push(sql);
      return { rows: [] };
    },
    commit: async () => {},
    close: async () => {},
  }));
  try {
    await migrateHouse();
    const schema = calls.find((sql) =>
      /create table if not exists house_revision/i.test(sql),
    );
    assert.doesNotMatch(schema, /payload/i);
    assert.match(
      calls.join(" "),
      /foreign key\s*\(id,version\) references house_revision\(campaign_id,version\) deferrable initially deferred/i,
    );
  } finally {
    connection.mock.restore();
  }
});
