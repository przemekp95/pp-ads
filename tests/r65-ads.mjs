import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { createHttp } from "../apps/api/main.ts";
import {
  migrateHouse,
  migrateDecisions,
  startEvents,
} from "../apps/api/ads/index.ts";
import { withConnection } from "../apps/api/ads/db.ts";
import { readReport, refreshReports } from "../apps/api/ads/reporting.ts";
import { sign } from "../packages/contracts/sign.ts";
import { createLedger } from "../infra/fast/live-ads.mjs";
import { decode } from "../infra/fast/probe.mjs";
import { windowFor } from "./r65-media.mjs";
import { reconcile } from "./r65-audit.mjs";

const dir = process.argv[2];
assert.match(dir, /^\.local\/r65-[a-zA-Z0-9]{6}$/);
assert.notEqual(process.env.PP_BIND_POD, "1");
const proof = JSON.parse(readFileSync(dir + "/proof.json"));
assert.equal(proof.length, 36);
const video = readFileSync(".local/media/spot.webm");
const secret = () => randomBytes(32).toString("hex");
Object.assign(process.env, {
  PP_PROFILE: "local",
  AUTHOR_TOKEN: secret(),
  REVIEWER_TOKEN: secret(),
  ISSUER_KEY: secret(),
});
const target = {
  publisher: "PP Stream",
  category: "science",
  placement: "mid-roll",
  content: "orbita",
};
const ledger = createLedger(),
  timeline = [],
  paid = [];
let app, origin, head;
async function start() {
  app = await createHttp("ads");
  await app.listen(0, "127.0.0.1");
  origin = await app.getUrl();
}
async function request(path, data, token) {
  return fetch(origin + "/api/v1/" + path, {
    method: "POST",
    headers: {
      origin,
      "content-type": Buffer.isBuffer(data) ? "video/webm" : "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...(token && head ? { "if-match": '"' + head.version + '"' } : {}),
    },
    body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(6000),
  });
}
async function post(path, data, token) {
  const res = await request(path, data, token);
  assert.equal(res.status, 201, path + " " + res.status);
  return res.json();
}
async function exhausted(ticket) {
  const pool = db.getPool(),
    sessions = [];
  try {
    for (let i = 0; i < pool.poolMax; i++)
      sessions.push(await pool.getConnection());
    assert.equal(pool.connectionsInUse, pool.poolMax);
    await assert.rejects(pool.getConnection(), /NJS-040/);
    const reply = await request("decisions", ticket);
    assert.ok(
      [500, 503].includes(reply.status),
      "pool response " + reply.status,
    );
    await reply.body.cancel();
  } finally {
    await Promise.all(sessions.map((s) => s.close()));
  }
}
async function take(marker, ticket) {
  const selected = await post("decisions", ticket);
  assert.equal(selected.campaign, head.id);
  const chosen = ledger.fillBreak(marker, {
    id: ticket.context.occurrence,
    durationMs: 10000,
  });
  const res = await request("decisions/media", ticket);
  assert.equal(res.status, 201);
  const input = Buffer.from(await res.arrayBuffer());
  assert.ok(input.equals(video));
  const frame = execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-xerror",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-i",
      "pipe:0",
      "-vf",
      "select=not(n),scale=16:16",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { input, timeout: 4000 },
  );
  assert.equal(frame.length, 768);
  assert.ok(ledger.frame(marker, chosen[0]));
  assert.equal(ledger.frame(marker, chosen[0]), null);
  const ack = await post("decisions/confirm", ticket);
  assert.equal(ack.duplicate, false);
  assert.equal((await post("decisions/confirm", ticket)).duplicate, true);
  paid.push(ticket.context.occurrence);
}
async function exercise(row, scenario) {
  const at = Date.now();
  const marker = windowFor(
    row.index + 1,
    row.startMs,
    row.startMs + Number(scenario === "late"),
  );
  const occurrence = randomUUID();
  const ticket = sign(
    {
      ...target,
      occurrence,
      session: randomUUID(),
      rights: scenario !== "rights",
      scope: "session",
      expires: Date.now() + 60000,
      codecs: ["vp9"],
      maxSeconds: 10,
    },
    process.env.ISSUER_KEY,
  );
  let result = "program";
  if (scenario === "late") assert.equal(marker, undefined);
  else if (scenario === "ads" || scenario === "pool" || scenario === "rights") {
    if (scenario === "ads") {
      await app.close();
      app = undefined;
      await assert.rejects(request("decisions", ticket), (err) =>
        ["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"].includes(
          err.cause?.code,
        ),
      );
      await start();
    } else if (scenario === "pool") await exhausted(ticket);
    else assert.deepEqual(await post("decisions", ticket), { fill: false });
    assert.ok(ledger.fillBreak(marker, null).every((s) => s.kind === "slate"));
    result = "slate";
  } else {
    await take(marker, ticket);
    result = "ad";
  }
  timeline.push({
    ...row,
    scenario,
    result,
    occurrence,
    marker: marker?.id,
    decisionUtc: new Date(at).toISOString(),
    decisionMs: Date.now() - at,
  });
}
const query = (sql) =>
  withConnection(async (c) => (await c.execute(sql, { id: head.id })).rows);
const backlog = async () =>
  (
    await query(
      "select count(*),count(r.event_id) from ad_outbox o left join ad_event_receipt r on r.event_id=o.event_id where o.campaign_id=:id",
    )
  )[0];
async function audit(cycle) {
  const before = await backlog();
  assert.ok(before[0] > before[1]);
  const startMs = Date.now();
  const stop = startEvents();
  try {
    for (let i = 0; i < 100; i++) {
      const [sent, received] = await backlog();
      if (sent === received) break;
      await wait(50);
    }
  } finally {
    await stop();
  }
  await refreshReports();
  const report = await withConnection((c) => readReport(c, head.id));
  const rows = await query(
    "select h.occurrence,h.state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id=:id",
  );
  const after = await backlog();
  reconcile(paid, rows, report, after);
  assert.deepEqual(
    ledger.entries().map((e) => e.decisionId),
    paid,
  );
  const status = {
    cycle,
    before,
    after,
    report,
    drainAndAuditMs: Date.now() - startMs,
  };
  writeFileSync(
    dir + "/ads-" + cycle + ".json",
    JSON.stringify({ timeline, status, rows }),
  );
  console.log(status);
}
const close = await isolatedOracle();
try {
  await migrateHouse();
  await migrateDecisions();
  await db.getPool().reconfigure({ queueTimeout: 250 });
  await start();
  head = await post(
    "campaigns",
    {
      ...target,
      name: "R65 local",
      start: "2025-01-01T00:00:00.000Z",
      end: "2099-01-01T00:00:00.000Z",
      priority: 100,
      cpm: 2000,
      budget: 20000000,
      daily: 20000000,
      pace: "fast",
      cap: 1,
      url: "https://pp.example/",
    },
    process.env.AUTHOR_TOKEN,
  );
  for (const step of ["spot", "approve", "start"])
    head = await post(
      "campaigns/" + head.id + "/" + step,
      step === "spot" ? video : {},
      step === "approve"
        ? process.env.REVIEWER_TOKEN
        : process.env.AUTHOR_TOKEN,
    );
  await startEvents()();
  for (const [index, row] of proof.entries()) {
    assert.equal(index, row.index);
    const decoded = decode(readFileSync(dir + "/r1a/" + index + ".ts"), index);
    assert.deepEqual(
      decoded,
      Array(2).fill({ picture: row.source, sound: true }),
    );
    const scenario =
      { 0: "late", 2: "rights", 3: "ads", 5: "pool", 7: "queue", 10: "rights" }[
        index % 12
      ] ?? row.fault;
    await exercise(row, scenario);
    if (index % 12 === 11) await audit((index + 1) / 12);
  }
} finally {
  try {
    await app?.close();
  } finally {
    await close();
  }
}
