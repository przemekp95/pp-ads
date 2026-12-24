import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import db from "oracledb";
import { sign } from "../dist/packages/contracts/sign.js";
import { localOracle } from "../dist/packages/contracts/local-oracle.js";
import { createHttp } from "../dist/apps/api/main.js";
import {
  connect,
  migrateHouse,
  migrateDecisions,
  startEvents,
} from "../dist/apps/api/ads/index.js";

assert.equal(process.env.PP_PROOF, "1", "Requires isolated proof DB");
assert.equal(process.env.PP_PROFILE, "local");
assert.notEqual(process.env.PP_BIND_POD, "1");
if (process.argv[2] === "worker") {
  await connect();
  await migrateHouse();
  await migrateDecisions();
  const app = await createHttp("ads");
  await app.listen(0, "127.0.0.1");
  // Test-only IPC. No operational control endpoint is exposed.
  const halt = process.argv[3] === "first" ? startEvents() : async () => {};
  await halt();
  process.once("message", () => {
    startEvents();
    process.send("running");
  });
  process.send(await app.getUrl());
} else await proof();

async function proof() {
  let child, origin;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, "exit");
    child.kill("SIGTERM");
    await exit;
  }
  let first = true;
  async function start() {
    child = fork(
      new URL(import.meta.url),
      ["worker", first ? "first" : "restart"],
      { execArgv: [] },
    );
    first = false;
    const signal = AbortSignal.timeout(20000);
    [origin] = await Promise.race([
      once(child, "message", { signal }),
      once(child, "exit", { signal }).then(() => {
        throw Error("Ads failed to start");
      }),
    ]);
  }
  async function post(path, data, expected = 201, actor, v) {
    const response = await fetch(`${origin}/api/v1/${path}`, {
      method: "POST",
      headers: {
        origin,
        "Content-Type": Buffer.isBuffer(data)
          ? "video/webm"
          : "application/json",
        ...(actor ? { Authorization: `Bearer ${actor}` } : {}),
        ...(v ? { "If-Match": `"${v}"` } : {}),
      },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected, path);
    return response.json();
  }
  const author = process.env.AUTHOR_TOKEN;
  const category = randomUUID();
  const target = {
    category,
    content: "orbita",
    publisher: "PP Stream",
    placement: "mid-roll",
  };
  function issue() {
    return sign(
      {
        ...target,
        occurrence: randomUUID(),
        session: randomUUID(),
        rights: true,
        scope: "session",
        expires: Date.now() + 60000,
        codecs: ["vp9"],
        maxSeconds: 10,
      },
      process.env.ISSUER_KEY,
    );
  }
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString: localOracle(process.env.PP_DB_CONNECT),
  });
  let h;
  async function change(action, data = {}, actor = author) {
    h = await post(`campaigns/${h.id}/${action}`, data, 201, actor, h.version);
  }
  try {
    await start();
    h = await post(
      "campaigns",
      {
        ...target,
        name: "Ledger proof",
        start: "2025-01-01T00:00:00.000Z",
        end: "2099-01-01T00:00:00.000Z",
        priority: 100,
        cpm: 2000,
        budget: 30000,
        daily: 20000,
        pace: "fast",
        cap: 1,
        url: "https://pp.example/",
      },
      201,
      author,
    );
    await change("spot", readFileSync(".local/media/spot.webm"));
    await change("approve", {}, process.env.REVIEWER_TOKEN);
    await change("start");
    const unused = issue();
    assert.equal((await post("decisions", unused)).campaign, h.id);
    assert.equal(
      (await post("decisions/report", unused)).reservedMicros,
      20000,
    );
    assert.equal((await post("decisions", issue())).fill, false);
    assert.equal((await post("decisions/release", unused)).reservedMicros, 0);
    assert.equal((await post("decisions/release", unused)).duplicate, true);
    await post("decisions/confirm", unused, 409);
    const ad = issue();
    assert.equal((await post("decisions", ad)).campaign, h.id);
    const ack = await fetch(`${origin}/api/v1/decisions/confirm`, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify(ad),
      signal: AbortSignal.timeout(10000),
    });
    await ack.body.cancel();
    await stop();
    await start();
    const retries = await Promise.all(
      Array.from({ length: 6 }, () => post("decisions/confirm", ad)),
    );
    for (const retry of retries) assert.equal(retry.duplicate, true);
    await post("decisions/release", ad, 409);
    assert.deepEqual(await post("decisions/report", ad), {
      state: "spent",
      duplicate: false,
      campaign: h.id,
      count: 1,
      spentMicros: 20000,
      reservedMicros: 0,
      reconciled: true,
    });
    assert.equal((await post("decisions", issue())).fill, false);
    assert.deepEqual(
      (
        await c.execute(
          `select a.state,s.result_state,s.debit_micros from ad_hold a join ad_settlement s on s.occurrence=a.occurrence where a.campaign_id=:id order by s.debit_micros`,
          { id: h.id },
        )
      ).rows,
      [
        ["released", "released", 0],
        ["spent", "spent", 20000],
      ],
    );
    await Promise.all([
      post("decisions/complete", ad),
      post("decisions/complete", ad),
    ]);
    await post("decisions/complete", unused, 409);
    await change("pause");
    assert.deepEqual(
      (
        await c.execute(
          "select event_type,count(*) from ad_outbox where campaign_id=:id group by event_type order by 1",
          { id: h.id },
        )
      ).rows,
      [
        ["AdCompleted", 1],
        ["AdImpressionConfirmed", 1],
        ["AdReserved", 2],
        ["CampaignBudgetExhausted", 1],
        ["CampaignPaused", 1],
        ["SettlementRecorded", 2],
      ],
    );
    const backlog = async () =>
      (
        await c.execute(
          "select count(*),count(r.event_id) from ad_outbox o left join ad_event_receipt r on r.event_id=o.event_id where o.campaign_id=:id",
          { id: h.id },
        )
      ).rows[0];
    assert.deepEqual(await backlog(), [8, 0]);
    const running = once(child, "message", {
      signal: AbortSignal.timeout(5000),
    });
    child.send("resume");
    await running;
    for (let i = 0; i < 60 && (await backlog())[1] !== 8; i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(await backlog(), [8, 8]);
    assert.equal((await post("decisions/report", ad)).spentMicros, 20000);
    console.log(
      "Worker paused during service, 8 receipts after recovery, one debit",
    );
    await change("end");
    console.log(
      "Oracle: release, discarded response body, Ads restart, six retries, one debit 20000 micro-PLN, reconciled",
    );
  } finally {
    await stop();
    await c.close();
  }
}
