import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { createHttp } from "../infra/federation/.compiled/apps/api/main.js";
import {
  migrate,
  migrateAds,
} from "../infra/federation/.compiled/apps/api/ads/index.js";

if (process.argv[2] === "worker") {
  const [login] = await once(process, "message");
  assert.match(login.connectString, /^127\.0\.0\.1:\d+\/FREEPDB1$/);
  // Only the test adapter uses an ephemeral port. Production's allowlist stays intact.
  await db.createPool({
    ...login,
    user: "PP_DEMO",
    poolMin: 0,
    poolMax: 2,
    poolTimeout: 1,
  });
  await migrate();
  await migrateAds();
  const app = await createHttp("ads", {
    PP_PROFILE: "local",
    PP_BIND_POD: "1",
  });
  await app.listen(0, "127.0.0.1");
  process.send(await app.getUrl());
  while (app.getHttpServer().listening) await wait(10);
  process.send("listener closed");
} else {
  let login;
  const cleanup = await isolatedOracle((credentials) => {
    login = credentials;
  });
  try {
    assert.ok(login?.password && login.connectString);
    await proof(login);
  } finally {
    await cleanup();
  }
}

async function proof(login) {
  const child = fork(new URL(import.meta.url), ["worker"], {
    execArgv: [],
    env: { PATH: process.env.PATH, PP_PROFILE: "local", PP_SERVICE: "ads" },
  });
  const exit = once(child, "exit");
  const stop = AbortSignal.timeout(30000);
  const message = () =>
    Promise.race([
      once(child, "message", { signal: stop }).then(([value]) => value),
      exit.then(() => {
        throw Error("Worker stopped before the expected checkpoint");
      }),
    ]);
  let blocker;
  try {
    const ready = message();
    child.send(login);
    const origin = await ready;
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    async function post(path, body) {
      const result = await fetch(origin + path, {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: stop,
      });
      assert.equal(result.status, 201);
      return result.json();
    }
    await post("/api/decision", { viewer: "A" });
    blocker = await db.getConnection();
    const held = await blocker.execute(
      "select token from impressions where charged is null for update",
    );
    assert.equal(held.rows.length, 1);
    const token = held.rows[0][0];
    const pending = post("/api/impression/" + token, {}).then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    // The handler first locks campaign, then waits for our impression lock.
    await waitForTransaction();
    const draining = message();
    assert.ok(child.kill("SIGTERM"));
    assert.equal(await draining, "listener closed");
    assert.equal(await campaignLocked(), true);
    await blocker.rollback();
    const reply = await pending;
    if (reply.error) throw reply.error;
    assert.deepEqual(reply.value, { duplicate: false });
    assert.deepEqual(
      await Promise.race([exit, wait(22000, null, { ref: false })]),
      [0, null],
    );
    const observer = await db.getConnection();
    try {
      const { rows } = await observer.execute(
        "select token, cost, retries from impressions where charged is not null",
      );
      assert.deepEqual(rows, [[token, 20000, 0]]);
      console.log(
        "Oracle SIGTERM: campaign locked during drain, HTTP 201, exit 0, one committed synthetic charge",
      );
    } finally {
      await observer.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await exit;
    await blocker?.close();
  }
}

async function campaignLocked() {
  const probe = await db.getConnection();
  try {
    await probe.execute("select id from campaign where id=1 for update nowait");
    return false;
  } catch (error) {
    if (error.code === "ORA-00054") return true;
    throw error;
  } finally {
    await probe.close();
  }
}

async function waitForTransaction() {
  for (let i = 0; i < 200; i++) {
    if (await campaignLocked()) return;
    await wait(20);
  }
  throw Error("No campaign lock before SIGTERM");
}
