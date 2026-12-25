import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import { createHttp } from "../apps/api/main.js";
import { closeStreamPool } from "../apps/api/stream/index.js";

test("public film shares one read until expiry or pool shutdown and retries misses", async (t) => {
  let now = 100;
  t.mock.method(performance, "now", () => now);
  let title = "Orbita";
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const execute = async () => {
    reads++;
    await gate;
    return { rows: title ? [["orbita", title]] : [] };
  };
  t.mock.method(db, "createPool", async () => ({
    getConnection: async () => ({ execute, close: async () => {} }),
    close: async () => {},
  }));
  const app = await createHttp("stream");
  t.after(async () => {
    await app.close();
    await closeStreamPool();
  });
  let arrivals = 0;
  app.use((_req: unknown, _res: unknown, next: () => void) => {
    if (++arrivals === 3) release();
    next();
  });
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/api/stream/film`;
  const get = () => fetch(url);
  const batch = Promise.all([get(), get(), get()]);
  for (const response of await batch)
    assert.deepEqual(await response.json(), { id: "orbita", title: "Orbita" });
  assert.equal(reads, 1);
  title = "New";
  now += 4999;
  assert.deepEqual(await (await get()).json(), {
    id: "orbita",
    title: "Orbita",
  });
  assert.equal(reads, 1);
  now++;
  assert.deepEqual(await (await get()).json(), { id: "orbita", title: "New" });
  assert.equal(reads, 2);
  await closeStreamPool();
  title = "";
  assert.equal((await get()).status, 404);
  title = "Recovered";
  assert.deepEqual(await (await get()).json(), { id: "orbita", title });
  assert.equal(reads, 4);
  const samples = await (await fetch((await app.getUrl()) + "/metrics")).text();
  assert.match(samples, /pp_stream_cache_hits_total 3\n/);
  assert.match(samples, /pp_stream_cache_misses_total 4\n/);
  assert.match(samples, /pp_stream_film_seconds_count 7\n/);
  assert.doesNotMatch(samples, /pp_outbox|Orbita/);
});
