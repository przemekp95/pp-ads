import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  scheduleRoute,
  readSchedule,
  approve,
  epg,
} from "../infra/fast/schedule.mjs";
import { runPlayout } from "../infra/fast/playout.mjs";
import { decode } from "../infra/fast/probe.mjs";
import { Quality } from "../infra/observability/quality.mjs";
import { baseline } from "../infra/observability/quality-audit.mjs";
import { SimProvider } from "../apps/api/c1/checkout.ts";
import { signedNotice } from "../apps/api/c1/payment-inbox.ts";
import { windowFor } from "./r65-media.mjs";
import { release, routedSource } from "./r67-release.mjs";
import { openJournal } from "./r67-inbox.mjs";

const source = process.argv[2];
assert.match(source, /^\.local\/r65-[a-zA-Z0-9]{6}$/);
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const candidate = json(source + "/plan.json"),
  trial = json(source + "/proof.json");
assert.equal(approve(candidate.draft).revision, candidate.revision);
assert.deepEqual(
  trial.slice(0, 4).map((row) => row.source),
  ["A", "B", "slate", "A"],
);
const operator = readFileSync(source + "/operator.jsonl");
const inputDigest = sha(operator);
const dir = mkdtempSync(".local/r67-");
console.log(dir);
const stable = dir + "/vod";
const files = { stable: stable + "/r1a", candidate: source + "/r2b" };
const secret = randomBytes(32);
const provider = new SimProvider(dir);
let db = openJournal(dir, provider, secret);
// Accelerated rollout stages only. P1 uses elapsed wall time without a clock jump.
let offset = -3 * 1800000;
const gate = release(
  (row) => db.record(row),
  () => Date.now() + offset,
);
const quality = new Quality();
const server = createServer(async (req, res) => {
  res.setHeader("cache-control", "no-store");
  try {
    if (
      req.headers.host !==
        server.address().address + ":" + server.address().port ||
      (req.method === "POST" && req.headers.origin !== origin)
    )
      return res.writeHead(403).end();
    if (await scheduleRoute(req, res, dir)) return;
    const match =
      /^\/viewer\/(\d{1,5})\/(index\.m3u8|(stable|candidate)\/(\d{1,3}\.ts))$/.exec(
        req.url,
      );
    if (!match || req.method !== "GET") return res.writeHead(404).end();
    const target = gate.route(match[1]);
    if (match[3] && match[3] !== target) return res.writeHead(410).end();
    const path = files[target] + "/" + (match[4] ?? "index.m3u8");
    const bytes = readFileSync(path);
    if (match[4])
      return res.writeHead(200, { "content-type": "video/mp2t" }).end(bytes);
    res
      .writeHead(200, { "content-type": "application/vnd.apple.mpegurl" })
      .end(bytes.toString().replace(/^(\d+\.ts)$/gm, target + "/$1"));
  } catch {
    res.writeHead(503).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const request = (path) =>
  fetch(origin + path, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
async function publish(values, status = 200) {
  const res = await fetch(origin + "/schedule/state", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ reason: "R67", ...values }),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, status);
  return (await res.json()).revision;
}
const viewer = "/viewer/1/";
const manifest = viewer + "index.m3u8";
async function probe(index, picture) {
  const list = await request(manifest);
  assert.equal(list.status, 200);
  const items = (await list.text())
    .split("\n")
    .filter((x) => x.endsWith(".ts"));
  assert.equal(
    items[index],
    (picture === "vod" ? "stable" : "candidate") + "/" + index + ".ts",
  );
  const res = await request(viewer + items[index]);
  assert.equal(res.status, 200);
  const bytes = Buffer.from(await res.arrayBuffer());
  const frames = decode(bytes, index);
  assert.deepEqual(frames, Array(2).fill({ picture, sound: true }));
  const path = items[index];
  const target = path.split("/")[0];
  const event = json(files[target] + "/events.json")[index];
  const input = routedSource({ path, frames }, event);
  db.record({
    kind: "probe",
    path,
    track: event.track,
    input,
    picture,
    index,
    digest: sha(bytes),
  });
  return input;
}
try {
  const draft = {
    startMs: candidate.draft.startMs,
    items: [{ asset: "orbita1", seconds: 30 }],
  };
  const first = await publish({ revision: null, draft });
  await runPlayout({
    dir: stable,
    plan: approve(readSchedule(dir).draft),
    maxSegments: 3,
    realtime: false,
  });
  await probe(0, "vod");
  const second = await publish({ revision: first, draft: candidate.draft });
  const prior = readSchedule(dir);
  const slots = approve(prior.draft).slots;
  for (const row of json(files.candidate + "/events.json").slice(0, 4)) {
    assert.equal(row.id, slots[0].id);
    assert.equal(row.startMs, slots[0].startMs + row.index * 2000);
    assert.equal(row.source, trial[row.index].source);
  }
  const counts = [];
  for (const percent of [1, 10, 50, 100]) {
    const start = Math.ceil((Date.now() + offset) / 2000) * 2000;
    const window = percent > 1 ? windowFor(percent, start, start) : undefined;
    if (percent > 1) offset += 1800000;
    gate.advance(percent, window);
    const viewers = Array.from({ length: 10000 }, (_, i) => String(i));
    const selected = viewers.filter((id) => gate.route(id) === "candidate");
    counts.push(selected.length);
    assert.ok(Math.abs(selected.length - percent * 100) <= 100);
    for (const [type, id] of [
      ["candidate", selected[0]],
      ["stable", viewers.find((v) => gate.route(v) === "stable")],
    ]) {
      if (percent === 100 && type === "stable") {
        assert.equal(id, undefined);
        continue;
      }
      const res = await request("/viewer/" + id + "/index.m3u8");
      assert.equal(res.status, 200);
      assert.ok((await res.text()).includes("\n" + type + "/0.ts\n"));
    }
  }
  const receipts = [1, 2].map((n) => {
    const order = { orderId: "order-" + n, tenant: "alpha", amount: n * 100 };
    const { transactionId } = db.order(gate, order);
    provider.settle(transactionId, "paid");
    return { eventId: "event-" + n, transactionId };
  });
  await db.receive(signedNotice(receipts[0], secret));
  await db.replay();
  const original = db.snapshot().credits;
  assert.equal(original.length, 1);
  function observe(source) {
    const row = quality.observe({ ...baseline, source }, { r1a: [], r2b: [] });
    db.record({ kind: "quality", trace: row.trace, events: row.events });
    return row;
  }
  observe(await probe(0, "A"));
  observe(await probe(1, "B"));
  const fired = observe(await probe(2, "slate"));
  assert.ok(
    fired.events.some(
      (e) =>
        e.alarm === "slate" && e.state === "firing" && e.severity === "page",
    ),
  );
  gate.incident(fired.trace);
  assert.equal((await request(manifest)).status, 503);
  assert.equal(gate.acknowledge(), true);
  assert.throws(
    () => db.order(gate, { orderId: "stopped", tenant: "alpha", amount: 1 }),
    /suspended/,
  );
  const before = db.snapshot();
  const stale = { revision: first, restoreRevision: first };
  await gate
    .rollback(async () => {
      await publish(stale, 409);
      return false;
    })
    .then(
      () => assert.fail("stale rollback"),
      (e) => assert.equal(e.message, "rollback unverified"),
    );
  assert.equal((await request(manifest)).status, 503);
  await gate.rollback(async () => {
    await db.receive(signedNotice(receipts[1], secret));
    const revision = await publish({
      revision: second,
      restoreRevision: first,
    });
    const restored = readSchedule(dir);
    assert.notEqual(revision, first);
    assert.equal(restored.revision, revision);
    assert.deepEqual(restored.audit.slice(0, -1), prior.audit);
    assert.equal(restored.audit.at(-1).restoreRevision, first);
    assert.deepEqual(epg(restored.draft).slots, epg(draft).slots);
    return true;
  });
  assert.equal((await request(viewer + "candidate/2.ts")).status, 410);
  const healthy = observe(await probe(2, "vod"));
  assert.ok(
    healthy.events.some(
      (e) =>
        e.alarm === "slate" &&
        e.state === "resolved" &&
        e.origin === fired.trace,
    ),
  );
  db.close();
  db = openJournal(dir, provider, secret);
  assert.deepEqual(
    db.snapshot().events.slice(0, before.events.length),
    before.events,
  );
  assert.deepEqual(db.snapshot().credits, original);
  assert.deepEqual(
    JSON.parse(JSON.stringify(db.snapshot().receipts)),
    receipts,
  );
  await assert.rejects(
    db.receive(
      signedNotice(
        { ...receipts[1], transactionId: receipts[0].transactionId },
        secret,
      ),
    ),
    /conflicting receipt/,
  );
  await db.receive(signedNotice(receipts[1], secret));
  await db.replay();
  const final = db.snapshot();
  await db.replay();
  assert.deepEqual(db.snapshot(), final);
  assert.deepEqual(
    final.credits.map((row) => row.amount),
    [100, 200],
  );
  assert.deepEqual(
    final.credits.map((row) => row.transactionId),
    receipts.map((n) => n.transactionId),
  );
  assert.throws(() => gate.order(), /suspended/);
  assert.equal(provider.all().length, 2);
  assert.equal(final.receipts.length, 2);
  assert.equal(inputDigest, sha(readFileSync(source + "/operator.jsonl")));
  const result = {
    base: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    node: process.version,
    inputDigest,
    counts,
    schedule: readSchedule(dir).audit.map((row) => row.revision),
    events: final.events,
    credits: final.credits.length,
    receipts: final.receipts.length,
    simulation: {
      virtualStageClock: true,
      syntheticBreaks: true,
      automatedAck: true,
      localSqliteCredits: true,
    },
    ordersPaused: true,
  };
  writeFileSync(dir + "/report.json", JSON.stringify(result, null, 2), {
    mode: 0o600,
  });
  console.log("PASS", counts, final.credits.length, final.receipts.length);
} finally {
  server.close();
  server.closeAllConnections();
  db.close();
  provider.close();
}
