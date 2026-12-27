import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import db from "oracledb";

const root = process.argv[2];
const connectString = "127.0.0.1:1521/FREEPDB1";
const secret = () => randomBytes(32).toString("hex");
const author = secret(),
  reviewer = secret();
const shared = {
  PATH: process.env.PATH,
  ISSUER_KEY: secret(),
  PP_DB_CONNECT: connectString,
};
const configs = {
  ads: {
    DB_PASS: process.env.DB_PASS,
    AUTHOR_TOKEN: author,
    REVIEWER_TOKEN: reviewer,
  },
  stream: { STREAM_PASS: process.env.STREAM_PASS },
};
const ports = { ads: 4321, stream: 4322 };
const running = new Map();
const video = readFileSync(`${root}/current/ads/.local/media/spot.webm`);

async function http(role, path, status = 200, body, headers = {}) {
  const origin = `http://127.0.0.1:${ports[role]}`;
  const response = await fetch(origin + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      origin,
      "content-type": Buffer.isBuffer(body) ? "video/webm" : "application/json",
      ...headers,
    },
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  assert.equal(
    response.status,
    status,
    `${role} ${path} HTTP ${response.status}`,
  );
  if (status === 404) return response.body.cancel();
  if (path.endsWith("/media")) return Buffer.from(await response.arrayBuffer());
  return response.json();
}
async function health(role) {
  const service = running.get(role);
  assert.equal(service.child.exitCode, null);
  assert.equal(service.child.signalCode, null);
  const result = await http(role, "/api/health");
  assert.equal(result.database, "Oracle");
  if (role === "stream") assert.equal(result.service, "stream");
  else assert.ok(Number.isInteger(result.version));
}
async function start(role, version) {
  assert.ok(!running.has(role));
  const cwd = `${root}/${version}/${role}`;
  const child = spawn("./start.sh", [], {
    cwd,
    env: { ...shared, ...configs[role] },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await once(child, "spawn");
  running.set(role, { child, version });
  for (let attempt = 0; ; attempt++) {
    await delay(100);
    if (child.exitCode !== null || child.signalCode !== null)
      throw Error(`${role} failed to start`);
    const sockets = execFileSync(
      "ss",
      ["-lntpH", "sport", "=", `:${ports[role]}`],
      { encoding: "utf8" },
    );
    if (sockets.includes(`pid=${child.pid},`)) break;
    assert.ok(attempt < 300, `${role} listen timeout`);
  }
  await health(role);
  await http(role, role === "ads" ? "/api/stream/film" : "/api/report", 404);
  await http(
    role,
    role === "ads" ? "/media/film.webm" : "/media/spot.webm",
    404,
  );
  console.log(role, version, child.pid, "healthy, foreign routes denied");
}
async function stop(role) {
  const { child } = running.get(role);
  if (child.exitCode !== null || child.signalCode !== null)
    throw Error(`${role} exited unexpectedly`);
  const done = once(child, "exit");
  assert.ok(child.kill("SIGTERM"));
  const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
  try {
    assert.deepEqual(await done, [null, "SIGTERM"]);
  } finally {
    clearTimeout(timer);
    running.delete(role);
  }
}
async function replace(role, version) {
  const peer = role === "ads" ? "stream" : "ads";
  const pid = running.get(peer).child.pid;
  await stop(role);
  await health(peer);
  await start(role, version);
  await health(peer);
  assert.equal(running.get(peer).child.pid, pid);
  console.log("peer", peer, pid, "healthy during and after replacement");
}

async function seed() {
  const url = "/api/v1/campaigns";
  let h = await http(
    "ads",
    url,
    201,
    {
      name: "Service rehearsal",
      category: "science",
      placement: "pre-roll",
      publisher: "PP Stream",
      content: "orbita",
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
    { authorization: `Bearer ${author}` },
  );
  for (const action of ["spot", "approve", "start"]) {
    h = await http(
      "ads",
      `${url}/${h.id}/${action}`,
      201,
      action === "spot" ? video : {},
      {
        authorization: `Bearer ${action === "approve" ? reviewer : author}`,
        "if-match": `"${h.version}"`,
      },
    );
  }
  return h;
}
async function matrix(ads) {
  const campaign = await seed();
  let count = 0;
  const decision = (path, body) =>
    http("stream", `/api/v1/decisions${path}`, 201, body);
  // Move one service at a time through all four pairs, then roll both back.
  for (const change of [
    ["ads", "previous"],
    ["stream", "previous"],
    ["ads", "current"],
    ["stream", "current"],
    ["ads", "current"],
    ["stream", "current"],
    ["ads", "previous"],
    ["stream", "previous"],
  ]) {
    const signed = await http("stream", "/api/v1/stream/break", 201, {
      vp9: true,
    });
    const choice = await decision("", signed);
    assert.deepEqual(choice, {
      fill: true,
      campaign: campaign.id,
      spot: campaign.spot,
      version: campaign.version,
    });
    assert.deepEqual(await decision("/media", signed), video);
    const receipt = await decision("/confirm", signed);
    count++;
    assert.deepEqual(receipt, {
      state: "spent",
      duplicate: false,
      campaign: campaign.id,
      count,
      spentMicros: count * 20000,
      reservedMicros: 0,
      reconciled: true,
    });
    console.log(
      "contract",
      running.get("ads").version,
      running.get("stream").version,
      count,
    );
    await replace(...change);
    assert.deepEqual(await decision("", signed), choice);
    assert.deepEqual(await decision("/confirm", signed), {
      ...receipt,
      duplicate: true,
    });
    const rows = await ads.execute(
      "select h.state,h.micros,s.result_state,s.debit_micros from ad_hold h join ad_settlement s on s.occurrence=h.occurrence where h.occurrence=:id",
      { id: signed.context.occurrence },
    );
    assert.deepEqual(rows.rows, [["spent", 20000, "spent", 20000]]);
  }
  console.log(
    "8 signed decisions, 8 retries, 8 single settlements, 160000 micro-PLN",
  );
}

async function rehearsal(ads) {
  if (process.argv[3] === "--continuity") {
    const { continuity } = await import("./acceptance-continuity.mjs");
    await start("ads", "current");
    await start("stream", "current");
    const pid = running.get("stream").child.pid;
    return continuity({
      db: ads,
      seed,
      stopAds: () => stop("ads"),
      startAds: () => start("ads", "current"),
      checkStream: async () => {
        await health("stream");
        assert.equal(running.get("stream").child.pid, pid);
        console.log("Stream healthy", pid);
      },
      confirm: (signed) =>
        http("stream", "/api/v1/decisions/confirm", 201, signed),
    });
  }
  await start("ads", "previous");
  await stop("ads");
  for (const role of ["ads", "stream"]) {
    await start(role, "current");
    await stop(role);
  }
  await start("stream", "previous");
  await start("ads", "previous");
  const stream = await db.getConnection({
    user: "PP_STREAM",
    password: configs.stream.STREAM_PASS,
    connectString,
  });
  try {
    const catalog =
      "select title from PP_STREAM.STREAM_CATALOG where film_id='orbita'";
    const campaign = "select id from PP_DEMO.CAMPAIGN where id=1";
    assert.deepEqual((await stream.execute(catalog)).rows, [["Orbita"]]);
    assert.deepEqual((await ads.execute(campaign)).rows, [[1]]);
    await assert.rejects(ads.execute(catalog), { errorNum: 942 });
    await assert.rejects(stream.execute(campaign), { errorNum: 942 });
    console.log("2 owner reads, 2 cross-schema ORA-00942");
  } finally {
    await stream.close();
  }
  await matrix(ads);
}

try {
  const ads = await db.getConnection({
    user: "PP_DEMO",
    password: configs.ads.DB_PASS,
    connectString,
  });
  try {
    await rehearsal(ads);
  } finally {
    await ads.close();
  }
} finally {
  await Promise.all([...running.keys()].map(stop));
}
