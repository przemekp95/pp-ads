import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AdClient } from "../apps/api/stream/ads-client.js";
import { BreakIssuer } from "../apps/api/stream/break.js";
import { destination } from "../apps/admin/routes.js";
import * as hls from "../apps/admin/stream/HlsPlayer.js";
import { vmapXml, vastXml } from "../packages/contracts/vast.js";
@Module({ controllers: [BreakIssuer, AdClient] })
class StreamFixture {}
test("CSAI HLS has its own Stream route", () =>
  assert.equal(destination("stream", "#csai"), "#csai"));
test("HLS fallback preserves program time including during an ad", () => {
  const slots = [
    { start: 0, end: 10 },
    { start: 16, end: 26 },
    { start: 32, end: 42 },
  ];
  assert.deepEqual(
    [0, 5, 12, 16, 19, 26, 29, 39].map((t) => hls.programTime(t, slots)),
    [0, 0, 2, 6, 6, 6, 9, 12],
  );
});
test("12s HLS VMAP and signed CSAI evidence", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    ISSUER_KEY: "a".repeat(64),
  });
  const app = await NestFactory.create(StreamFixture, { logger: false });
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const result = await fetch(origin + "/api/v1/stream/vmap/hls");
  assert.equal(result.status, 200);
  assert.equal(await result.text(), vmapXml(6, 12));
  const response = await fetch(origin + "/api/v1/stream/break", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({
      vp9: true,
      session: randomUUID(),
      placement: "mid-roll",
      evidence: "csai",
    }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).context.evidence, "csai");
});
test("SSAI reserves through preceding ad time plus two minutes", (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    ISSUER_KEY: "a".repeat(64),
  });
  const startedAt = Date.now();
  const result = new BreakIssuer().issueSsai({
    session: randomUUID(),
    placement: "post-roll",
    startedAt,
    offsetSeconds: 32,
  });
  assert.equal(result.context.expires, startedAt + 152000);
  assert.equal(result.context.evidence, "ssai");
});
test("Stream exposes selected VAST on the local origin and relays events", async (t) => {
  const app = await NestFactory.create(StreamFixture, { logger: false });
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const upstream = "http://127.0.0.1:4321",
    id = randomUUID(),
    choice = {
      fill: true,
      campaign: randomUUID(),
      spot: randomUUID(),
      version: 1,
    } as const;
  const request = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const response = url.endsWith("/vast")
      ? new Response(vastXml(upstream, id, choice), {
          headers: { "content-type": "application/xml" },
        })
      : Response.json({ ok: true });
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  for (const op of ["vast", "events"]) {
    const r = await request(origin + "/api/v1/decisions/" + op, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(r.status, 200);
    if (op === "vast")
      assert.equal(await r.text(), vastXml(origin, id, choice));
  }
});
import { frameEvents } from "../apps/admin/stream/FrameEvents.js";
test("HLS serializes evidence behind first frame ACK even if spot ends", async (t) => {
  const received: string[] = [];
  let ack!: () => void;
  const gate = new Promise<void>((resolve) => {
    ack = resolve;
  });
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, options: RequestInit) => {
      const { event } = JSON.parse(String(options.body));
      received.push(event.type);
      if (event.type === "first-frame") await gate;
      return Response.json({ state: "spent", completed: true });
    },
  );
  const observer = frameEvents(
    { context: { evidence: "csai", maxSeconds: 10 } as never, signature: "s" },
    "csai",
    0,
    10,
    false,
    "pre-roll",
    () => false,
  );
  for (const mediaTime of [0, 2.6, 5.3, 7.7, 9.98])
    observer.frame(
      { mediaTime, presentedFrames: 1 } as VideoFrameCallbackMetadata,
      { length: 1, start: () => 0, end: () => 10 },
    );
  const finish = observer.finish();
  assert.deepEqual(received, ["first-frame"]);
  ack();
  await finish;
  assert.deepEqual(received, [
    "first-frame",
    "start",
    "q1",
    "q2",
    "q3",
    "complete",
  ]);
});
test("media errors before presentation carry zero evidence, with no confirmation", async (t) => {
  const received: unknown[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, options: RequestInit) => {
      const { event } = JSON.parse(String(options.body));
      received.push([event.type, event.frames]);
      return Response.json({});
    },
  );
  const observer = frameEvents(
    { context: { evidence: "csai", maxSeconds: 10 } as never, signature: "s" },
    "csai",
    0,
    10,
    false,
    "pre-roll",
    () => false,
  );
  await observer.error();
  assert.deepEqual(received, [["error", 0]]);
});
test("combined demo points HLS CSAI at Stream", () => {
  assert.equal(destination("demo", "#csai"), "http://127.0.0.1:4322/#csai");
});
test("pilot fallback clamps stale program position to 12 seconds", () => {
  assert.equal(hls.programTime(90, []), 12);
});
