import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import db from "oracledb";
import { connect, transaction } from "../dist/apps/api/ads/db.js";
import {
  createHouse,
  listHouse,
  readSpot,
  getHouse,
  updateHouse,
  migrateHouse,
} from "../dist/apps/api/ads/house-store.js";

const fields = {
  name: "Orbita",
  publisher: "PP",
  placement: "pre",
  category: "science",
  content: "orbita",
  start: "2030-01-01T00:00:00.000Z",
  end: "2030-02-01T00:00:00.000Z",
  priority: 1,
  cpm: 2000,
  budget: 100000,
  daily: 20000,
  pace: "even",
  cap: 1,
  url: "https://pp.example/test",
};
async function page(expected, historyId) {
  const spy = mock.method(db.Connection.prototype, "execute");
  try {
    for (const limit of [1, 5]) {
      spy.mock.resetCalls();
      const start = performance.now();
      const result = await listHouse(0, limit, historyId);
      console.log(historyId ? "history" : "campaigns", {
        limit,
        queries: spy.mock.callCount(),
        ms: performance.now() - start,
        bytes: Buffer.byteLength(JSON.stringify(result)),
      });
      assert.equal(spy.mock.callCount(), 1);
      assert.deepEqual(result, expected.slice(0, limit));
    }
    assert.deepEqual(await listHouse(1, 2, historyId), expected.slice(1, 3));
    spy.mock.resetCalls();
    const cursor = historyId ? String(expected[0].version) : expected[0].id;
    assert.deepEqual(
      await listHouse(0, 2, historyId, "pp-solutions", cursor),
      expected.slice(1, 3),
    );
    assert.equal(spy.mock.callCount(), 1);
    assert.doesNotMatch(spy.mock.calls[0].arguments[0], /\boffset\b/i);
  } finally {
    spy.mock.restore();
  }
}
const campaigns = [];
const spots = [randomUUID(), randomUUID()];
await connect();
try {
  await migrateHouse();

  for (let i = 0; i < 5; i++)
    campaigns.unshift(await createHouse(fields, "author"));
  const draft = campaigns[0];
  const { id } = draft;
  assert.deepEqual(draft, {
    ...fields,
    id,
    author: "author",
    actor: "author",
    version: 1,
    spot: null,
    status: "draft",
    updated: draft.updated,
  });
  await assert.rejects(getHouse(randomUUID()), { status: 404 });
  await assert.rejects(listHouse(0, 20, randomUUID()), { status: 404 });
  assert.deepEqual(await listHouse(99, 20, id), []);
  await assert.rejects(readSpot(id), { status: 404 });
  const uploads = [Buffer.alloc(70001, 1), Buffer.alloc(70002, 2)];
  const race = await Promise.allSettled(
    uploads.map((video, index) =>
      updateHouse(
        id,
        1,
        (current) => ({ ...current, version: 2, spot: spots[index] }),
        video,
      ),
    ),
  );
  const winner = race.findIndex((r) => r.status === "fulfilled");
  assert.notEqual(winner, -1);
  assert.equal(race[1 - winner].reason.status, 409);
  const history = [race[winner].value, draft];
  for (const version of [3, 4, 5]) {
    history.unshift(
      await updateHouse(id, version - 1, (current) => ({
        ...current,
        version,
        name: `Orbita ${version}`,
      })),
    );
  }
  await migrateHouse();
  assert.deepEqual(await getHouse(id), history[0]);
  assert.deepEqual(await readSpot(id), uploads[winner]);
  campaigns[0] = history[0];
  await page(campaigns);
  await page(history, id);
} finally {
  try {
    await transaction(async (c) => {
      for (const { id } of campaigns) {
        await c.execute("delete from house_revision where campaign_id=:id", {
          id,
        });
        await c.execute("delete from house_campaign where id=:id", { id });
      }
      for (const id of spots)
        await c.execute("delete from house_spot where id=:id", { id });
    });
  } finally {
    await db.getPool().close(0);
  }
}
