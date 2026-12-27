// node --import tsx tests/history-oracle.mjs
import { players } from "./history-browser.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mock } from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { createHttp } from "../apps/api/main.ts";
process.env.PP_PROFILE = "local";
const app = await createHttp("stream");
await app.listen(0, "127.0.0.1");
const origin = await app.getUrl();
const url = `${origin}/api/v1/stream/history/orbita`;
async function request(body, status = body ? 201 : 200) {
  const response = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}
let close;
try {
  close = await isolatedOracle();
  // Only the owner differs in this disposable database.
  const schema = await readFile("scripts/history.sql", "utf8");
  const c = await db.getConnection();
  try {
    await c.execute(
      schema
        .slice(schema.indexOf("create table"), schema.indexOf(";"))
        .replace("PP_STREAM.", ""),
    );
    mock.method(db, "createPool", async () => db.getPool());
    const a = randomUUID(),
      b = randomUUID();
    assert.deepEqual(await request(), { revision: 0, positionMs: null });
    const first = { device: a, revision: 0, positionMs: 17000 };
    await request(first);
    await request(first, 409);
    assert.deepEqual(await request(), { revision: 1, positionMs: 17000 });
    await request({ device: b, revision: 1, positionMs: 33500 });
    await request({ device: a, revision: 1, positionMs: 19000 }, 409);
    assert.deepEqual(await request(), { revision: 2, positionMs: 33500 });
    await request({ revision: 2, positionMs: null });
    await request({ device: b, revision: 2, positionMs: 37000 }, 409);
    assert.deepEqual(await request(), { revision: 3, positionMs: null });
    assert.deepEqual(
      (await c.execute("select device_id,position_ms from stream_history"))
        .rows,
      [[null, null]],
    );
    await players(origin);
    console.log(
      "A 17s → B 17s → B saves 33.5s → delayed A 409 → delete → delayed B 409 → empty",
    );
  } finally {
    await c.close();
  }
} finally {
  mock.restoreAll();
  await app.close();
  await close?.();
}
