// npm run build && node tests/billing-oracle.mjs
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { seedCampaign } from "./ads-fixture.mjs";
import { sign } from "../dist/packages/contracts/sign.js";
import {
  migrateHouse,
  migrateDecisions,
  expireReservations,
} from "../dist/apps/api/ads/index.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { createHttp } from "../dist/apps/api/main.js";
process.env.ISSUER_KEY = randomBytes(32).toString("hex");
process.env.PP_PROFILE = "local";
delete process.env.PP_ALLOW_SYNTHETIC_PLAYER;
const app = await createHttp("ads");
await app.listen(0, "127.0.0.1");
const origin = await app.getUrl();
async function send(path, body, status = 201) {
  const response = await fetch(`${origin}/api/v1/decisions${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, path + " " + response.status);
  return response.json();
}
function event(ticket, type, extra = {}) {
  return {
    ...ticket,
    event: {
      id: randomUUID(),
      type,
      source: "player",
      mode: ticket.context.evidence,
      frames: 1,
      mediaMs: 0,
      atMs: Date.now(),
      automated: false,
      ...extra,
    },
  };
}
async function reserve(ttl = 60000) {
  const now = Date.now();
  const ticket = sign(
    {
      publisher: "PP Stream",
      category: "science",
      placement: "pre-roll",
      content: "orbita",
      occurrence: randomUUID(),
      session: randomUUID(),
      scope: "session",
      rights: true,
      codecs: ["vp9"],
      maxSeconds: 10,
      expires: now + ttl,
      evidence: "csai",
    },
    process.env.ISSUER_KEY,
  );
  assert.equal((await send("", ticket)).fill, true);
  return ticket;
}
let close;
try {
  close = await isolatedOracle();
  await migrateHouse();
  await migrateDecisions();
  await transaction((c) =>
    seedCampaign(c, "proof", "pp-solutions", { budget: 500000, daily: 500000 }),
  );
  const first = await reserve();
  await send("/confirm", first, 403);
  await send(
    "/confirm",
    { ...event(first, "first-frame"), signature: "0".repeat(64) },
    403,
  );
  for (const type of [
    "prefetch",
    "manifest",
    "segment",
    "q1",
    "click",
    "error",
  ]) {
    const result = await send("/events", event(first, type));
    assert.equal(result.spentMicros, 0);
    if (type === "q1") assert.equal(result.verdict, "review");
  }
  for (const change of [
    { source: "server" },
    { automated: true },
    { frames: 0 },
    { mediaMs: 9800 },
    { atMs: Date.now() + 10000 },
  ]) {
    const result = await send("/confirm", event(first, "first-frame", change));
    assert.equal(result.spentMicros, 0);
    assert.equal(result.verdict, "review");
  }
  const frame = event(first, "first-frame");
  const results = await Promise.all(
    [frame, frame, event(first, "first-frame")].map((body) =>
      send("/confirm", body),
    ),
  );
  assert.equal(results.filter((r) => !r.duplicate).length, 1);
  assert.ok(
    results.every((r) => r.spentMicros === 20000 && r.state === "spent"),
  );
  await send("/events", event(first, "start", { id: frame.event.id }), 409);
  await send(
    "/confirm",
    { ...frame, event: { ...frame.event, frames: 99 } },
    409,
  );
  const crossSource = await send(
    "/confirm",
    event(first, "first-frame", { source: "server" }),
  );
  assert.equal(crossSource.duplicate, true);
  assert.equal(crossSource.spentMicros, 20000);
  assert.equal(
    (await send("/events", event(first, "q1", { mediaMs: 2500 }))).reason,
    "before-start",
  );
  const started = Date.now();
  const stages = [
    ["start", 0],
    ["click", 50],
    ["q1", 2500],
    ["q2", 5000],
    ["q3", 7500],
    ["complete", 9900],
  ];
  for (const [type, mediaMs] of stages) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, started + mediaMs - Date.now())),
    );
    const result = await send(
      type === "complete" ? "/complete" : "/events",
      event(first, type, { mediaMs, frames: mediaMs + 1 }),
    );
    assert.equal(result.verdict, "accepted", type);
    assert.equal(result.spentMicros, 20000);
  }
  const released = await reserve();
  await send(
    "/confirm",
    event(released, "first-frame", { id: frame.event.id }),
    409,
  );
  await send("/release", released);
  assert.equal(
    (await send("/confirm", event(released, "first-frame"))).verdict,
    "review",
  );
  const late = await reserve(1200);
  await new Promise((resolve) =>
    setTimeout(resolve, late.context.expires - Date.now() + 30),
  );
  await Promise.all([
    expireReservations(),
    send("/confirm", event(late, "first-frame")),
  ]);
  await expireReservations();
  await transaction(async (c) => {
    const totals = (
      await c.execute(
        "select result_state,count(*),sum(debit_micros) from ad_settlement group by result_state order by 1",
      )
    ).rows;
    assert.deepEqual(totals, [
      ["released", 2, 0],
      ["spent", 1, 20000],
    ]);
    const counts = (
      await c.execute(
        "select event_type,count(*) from ad_playback_event where verdict='accepted' group by event_type order by 1",
      )
    ).rows;
    const accepted = new Map(counts);
    for (const [type] of stages) assert.equal(accepted.get(type), 1, type);
    assert.equal(
      (
        await c.execute(
          "select count(*) from ad_playback_event where verdict='review' and occurrence in (:a,:b)",
          { a: released.context.occurrence, b: late.context.occurrence },
        )
      ).rows[0][0],
      2,
    );
    const frames = (
      await c.execute(
        "select source_kind,media_ms,frames,verdict,reason from ad_playback_event where event_type='first-frame' order by received_ms,event_id",
      )
    ).rows;
    assert.equal(frames.filter((row) => row[3] === "accepted").length, 1);
    assert.equal(frames.filter((row) => row[4] === "late").length, 2);
    console.log(JSON.stringify({ totals, counts, frames }));
  });
} finally {
  await app.close();
  await close?.();
}
