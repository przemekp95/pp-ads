import { randomBytes, createHash } from "node:crypto";
import { mock } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { runC3 } from "./c3-flow.mjs";
import { audit, checkDenials } from "./c3-u5-evidence.mjs";
import { createHttp } from "../dist/apps/api/main.js";
import { migrateHouse, migrateDecisions } from "../dist/apps/api/ads/index.js";

async function publish(server, video) {
  let value;
  for (const action of ["", "spot", "approve", "start"]) {
    const token =
      action === "approve"
        ? process.env.REVIEWER_TOKEN
        : process.env.AUTHOR_TOKEN;
    const response = await fetch(
      server +
        "/api/v1/campaigns" +
        (action ? "/" + value.id + "/" + action : ""),
      {
        method: "POST",
        headers: {
          origin: server,
          authorization: "Bearer " + token,
          "content-type": action === "spot" ? "video/webm" : "application/json",
          ...(value ? { "if-match": '"' + value.version + '"' } : {}),
        },
        body:
          action === "spot"
            ? video
            : JSON.stringify(
                action
                  ? {}
                  : {
                      name: "C3 U5 test",
                      category: "science",
                      placement: "pre-roll",
                      publisher: "PP Stream",
                      content: "orbita",
                      start: "2025-01-01T00:00:00.000Z",
                      end: "2099-01-01T00:00:00.000Z",
                      priority: 100,
                      cpm: 2000,
                      budget: 100000000,
                      daily: 100000000,
                      pace: "fast",
                      cap: 1,
                      url: "https://pp.example/",
                    },
              ),
      },
    );
    assert.equal(response.status, 201, "campaign " + action);
    value = await response.json();
  }
  assert.equal(value.status, "running");
  return value;
}

export async function play({ count, binding, hash }) {
  const { playbackReceipt } = await import("/receipt.js");
  const video = document.querySelector("video");
  async function post(path, data) {
    const r = await fetch("/api/v1/" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
    if (r.status !== 201) throw Error(path + " " + r.status);
    return path === "decisions/media" ? r.blob() : r.json();
  }
  for (let i = 0; i < count; i++) {
    const session = crypto.randomUUID();
    const signed = await post("stream/break", {
      vp9: true,
      session,
      evidence: "csai",
      placement: "pre-roll",
    });
    const { occurrence } = signed.context;
    if (signed.context.session !== session) throw Error("session mismatch");
    await window.reserveSpot(occurrence);
    const decision = await post("decisions", signed);
    if (
      !decision.fill ||
      decision.campaign !== binding.campaign ||
      decision.spot !== binding.spot ||
      decision.version !== binding.version
    )
      throw Error("unexpected decision " + i);
    const media = await post("decisions/media", signed);
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      await media.arrayBuffer(),
    );
    if (
      Array.from(new Uint8Array(bytes), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("") !== hash
    )
      throw Error("wrong spot");
    const url = URL.createObjectURL(media);
    try {
      video.src = url;
      const presented = new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(Error("missing frame")), 5000);
        video.requestVideoFrameCallback((_, meta) => {
          clearTimeout(timer);
          ok(meta);
        });
      });
      await video.play();
      const meta = await presented;
      video.pause();
      if (!(
        meta.mediaTime >= 0 &&
        meta.mediaTime < 0.25 &&
        meta.width > 0 &&
        meta.presentedFrames > 0
      ))
        throw Error("unexpected frame");
      const receipt = playbackReceipt(signed, "csai", meta);
      for (const duplicate of i === 0 ? [false, true] : [false]) {
        const ack = await post("decisions/confirm", receipt);
        if (
          ack.state !== "spent" ||
          ack.verdict !== "accepted" ||
          ack.campaign !== binding.campaign ||
          ack.duplicate !== duplicate ||
          ack.count !== i + 1 ||
          ack.spentMicros !== (i + 1) * 20000
        )
          throw Error("receipt mismatch " + i);
      }
      const { id: eventId, atMs, mediaMs, frames } = receipt.event;
      await window.chargeSpot({
        occurrence,
        eventId,
        atMs,
        mediaMs,
        frames,
        session,
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

async function denied(c, origin, binding) {
  const ids = [];
  async function post(path, data) {
    const response = await fetch(origin + "/api/v1/" + path, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(6000),
    });
    assert.equal(response.status, 201, path);
    return response.json();
  }
  for (let i = 0; i < 20; i++) {
    const signed = await post("stream/break", {
      vp9: true,
      placement: "pre-roll",
      evidence: "csai",
      session: crypto.randomUUID(),
    });
    assert.deepEqual(await post("decisions", signed), { fill: false });
    ids.push(signed.context.occurrence);
  }
  const { rows } = await c.execute(
    `select a.occurrence,json_value(a.outcome,'$.fill'),h.occurrence,s.occurrence,o.event_id
from ad_choice a left join ad_hold h on h.occurrence=a.occurrence
left join ad_settlement s on s.occurrence=a.occurrence
left join ad_outbox o on o.occurrence=a.occurrence and o.event_type='AdReserved'
where a.occurrence in (${ids.map((_, i) => ":" + (i + 1)).join(",")})`,
    ids,
  );
  checkDenials(ids, rows);
  const head = await c.execute(
    `select r.version,r.status from house_campaign t join house_revision r on r.campaign_id=t.id and r.version=t.version where t.id=:campaign and t.tenant_id=:tenant`,
    [binding.campaign, binding.tenant],
  );
  assert.deepEqual(head.rows, [[binding.version + 1, "ended"]]);
  return ids;
}

async function setup() {
  const secret = () => randomBytes(32).toString("hex");
  Object.assign(process.env, {
    PP_PROFILE: "local",
    PP_BIND_POD: "0",
    PP_ALLOW_SYNTHETIC_PLAYER: "1",
    AUTHOR_TOKEN: secret(),
    REVIEWER_TOKEN: secret(),
    ISSUER_KEY: secret(),
    REPORT_SIGNING_KEY: secret(),
  });
  const ads = await createHttp("ads");
  const stream = await createHttp("stream");
  let binding, proof, beforeRefund;
  const frames = [];
  const request = globalThis.fetch;
  try {
    await ads.listen(0, "127.0.0.1");
    await stream.listen(0, "127.0.0.1");
    const origin = await stream.getUrl(),
      server = await ads.getUrl();
    const proxy = mock.method(globalThis, "fetch", (url, init) =>
      String(url).startsWith("http://127.0.0.1:4321/")
        ? request(server + new URL(url).pathname, {
            ...init,
            headers: { ...init.headers, origin: server },
          })
        : request(url, init),
    );
    await runC3({
      tenant: "pp-solutions",
      async firstFrames(page, video, count, reserve, charge, payment) {
        await migrateHouse();
        await migrateDecisions();
        const { id, spot, version } = await publish(server, video);
        binding = {
          campaign: id,
          spot,
          version,
          tenant: payment.tenant,
          orderId: payment.orderId,
          transactionId: payment.transactionId,
        };
        const player = await page.context().browser().newPage();
        try {
          await player.route(origin + "/", (r) =>
            r.fulfill({
              contentType: "text/html",
              body: "<video muted playsinline></video>",
            }),
          );
          await player.route(origin + "/receipt.js", (r) =>
            r.fulfill({
              contentType: "text/javascript",
              path: resolve("dist/apps/admin/stream/receipt.js"),
            }),
          );
          await player.goto(origin);
          await player.exposeFunction("reserveSpot", reserve);
          await player.exposeFunction("chargeSpot", async (frame) => {
            await charge(frame.occurrence, frame.eventId);
            frames.push(frame);
            if (frames.length % 100 === 0)
              console.log("U5 first frames", frames.length);
          });
          await player.evaluate(play, {
            binding,
            count,
            hash: createHash("sha256").update(video).digest("hex"),
          });
          return frames.length;
        } finally {
          await player.close();
        }
      },
      async end() {
        const response = await fetch(
          server + "/api/v1/campaigns/" + binding.campaign + "/end",
          {
            method: "POST",
            headers: {
              origin: server,
              authorization: "Bearer " + process.env.AUTHOR_TOKEN,
              "if-match": '"' + binding.version + '"',
              "content-type": "application/json",
            },
            body: "{}",
          },
        );
        assert.equal(response.status, 201);
        const ended = await response.json();
        assert.deepEqual(
          [ended.id, ended.version, ended.status],
          [binding.campaign, binding.version + 1, "ended"],
        );
      },
      async final(c, history, restored) {
        const afterRefund = await denied(c, origin, binding);
        assert.equal(new Set([...beforeRefund, ...afterRefund]).size, 40);
        assert.deepEqual(await restored.history(), history);
        assert.deepEqual(
          await audit(c, server, binding, frames, history),
          proof,
        );
        return { beforeRefund, afterRefund };
      },
      async before(c, history) {
        proof = await audit(c, server, binding, frames, history);
      },
      async after(c, history, restored) {
        const { occurrence, eventId } = frames[0];
        await restored.reserve(occurrence);
        await restored.charge(occurrence, eventId);
        assert.deepEqual(await restored.history(), history);
        assert.deepEqual(
          await audit(c, server, binding, frames, history),
          proof,
        );
        beforeRefund = await denied(c, origin, binding);
        return { binding, frames, ...proof };
      },
    });
    proxy.mock.restore();
  } finally {
    await stream.close();
    await ads.close();
  }
}
if (import.meta.main) await setup();
