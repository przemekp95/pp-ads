import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import * as stream from "../apps/api/stream/index.js";

test("concurrent Stream probes share a bounded pool and return failed checkouts", async (t) => {
  const execute = t.mock.fn(async () => {});
  const release = t.mock.fn(async () => {});
  const checkout = async () => ({ execute, close: release });
  const standalone = t.mock.method(db, "getConnection", checkout);
  const close = t.mock.fn(async () => {});
  const pools: db.PoolAttributes[] = [];
  t.mock.method(db, "createPool", async (options: db.PoolAttributes) => {
    pools.push(options);
    return { getConnection: checkout, close };
  });
  const results = await Promise.all(
    Array.from({ length: 16 }, () => stream.streamHealth()),
  );
  assert.equal(standalone.mock.callCount(), 0);
  assert.equal(pools.length, 1);
  const options = pools[0];
  assert.equal(options.user, "PP_STREAM");
  assert.equal(options.poolAlias, "stream_local");
  assert.equal(options.poolMin, 0);
  assert.ok(options.poolMax && options.poolMax > 0 && options.poolMax <= 4);
  assert.ok(
    options.poolTimeout && options.poolTimeout > 0 && options.poolTimeout <= 5,
  );
  assert.ok(options.queueMax && options.queueMax > 0 && options.queueMax <= 32);
  assert.ok(
    options.queueTimeout &&
      options.queueTimeout > 0 &&
      options.queueTimeout <= 2000,
  );
  for (const result of results)
    assert.deepEqual(result, { database: "Oracle", service: "stream" });
  execute.mock.mockImplementationOnce(async () => {
    throw Error("offline");
  });
  await assert.rejects(stream.streamHealth(), /offline/);
  assert.equal(execute.mock.callCount(), 17);
  assert.equal(release.mock.callCount(), 17);
  await stream.closeStreamPool();
  await stream.closeStreamPool();
  assert.equal(close.mock.callCount(), 1);
});

test("Stream retries initialization after pool creation fails", async (t) => {
  const create = t.mock.method(db, "createPool", async () => {
    throw Error("unavailable");
  });
  t.mock.method(db, "getConnection", async () => {
    throw Error("standalone");
  });
  for (let i = 0; i < 2; i++)
    await assert.rejects(stream.streamHealth(), /unavailable/);
  assert.equal(create.mock.callCount(), 2);
});

test("Stream startup retries only transient pool acquisition timeouts", async () => {
  const timeout = Object.assign(new Error("queue"), { code: "NJS-040" });
  let calls = 0;
  await stream.prepareStream(async () => {
    if (++calls < 3) throw timeout;
  });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(
    stream.prepareStream(async () => {
      calls++;
      throw timeout;
    }),
    timeout,
  );
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(
    stream.prepareStream(async () => {
      calls++;
      throw Error("credentials");
    }),
    /credentials/,
  );
  assert.equal(calls, 1);
});
