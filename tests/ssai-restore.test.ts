import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { ResumeCache } from "../apps/api/stream/ssai-resume.js";
import { signTimeline } from "../apps/api/stream/hls-timeline.js";
import { settle } from "../apps/admin/stream/Playback.js";
import type { Signed } from "../packages/contracts/break.js";

process.env.ISSUER_KEY = randomBytes(32).toString("hex");
function fixture() {
  const session = randomUUID();
  const signed = {
    context: {
      session,
      evidence: "ssai",
      expires: 300,
      occurrence: randomUUID(),
    },
    signature: "test",
  } as Signed;
  const base = {
    session,
    startedAt: 1,
    playlist: "a",
    breaks: [{ start: 0, end: 10, signed }],
  };
  return { ...base, signature: signTimeline(base) };
}
test("restore is single-use per tab nonce, session, browser and valid deadline", async () => {
  const cache = new ResumeCache();
  const data = fixture();
  const browser = randomUUID();
  const nonce = cache.save(data, browser, 100);
  assert.ok(nonce);
  const key = { session: data.session, nonce };
  assert.equal(cache.take(key, randomUUID(), 110), undefined);
  assert.equal(
    cache.take({ ...key, session: randomUUID() }, browser, 110),
    undefined,
  );
  cache.observe({ ...data.breaks[0].signed, event: { type: "first-frame" } });
  const results = await Promise.all(
    [1, 2].map(async () => cache.take(key, browser, 120)),
  );
  const result = results.find(Boolean);
  assert.ok(result);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(result.floor, 10);
  assert.deepEqual(result.timeline, data);
  assert.notEqual(result.nonce, nonce);
  assert.equal(cache.take(key, browser, 121), undefined);
  assert.equal(
    cache.take({ ...key, nonce: result.nonce }, browser, 300),
    undefined,
  );
});
test("overflow or oversized timelines cannot displace unexpired state", () => {
  const cache = new ResumeCache();
  const browser = randomUUID();
  assert.equal(
    cache.save({ ...fixture(), playlist: "x".repeat(20000) }, browser, 100),
    undefined,
  );
  const first = fixture();
  const nonce = cache.save(first, browser, 100);
  for (let i = 1; i < 128; i++) assert.ok(cache.save(fixture(), browser, 100));
  assert.equal(cache.save(fixture(), browser, 101), undefined);
  assert.ok(cache.take({ session: first.session, nonce }, browser, 102));
  assert.ok(cache.save(fixture(), browser, 301) === undefined);
});
test("keepalive quota rejection retries identical evidence via regular fetch", async (t) => {
  const requests: RequestInit[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      requests.push(init);
      if (init.keepalive) throw new TypeError("Queue full");
      return Response.json({ state: "spent" });
    },
  );
  await settle(
    fixture().breaks[0].signed,
    true,
    false,
    "pre-roll",
    () => false,
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0].keepalive, true);
  assert.ok(!requests[1].keepalive);
  assert.equal(requests[0].body, requests[1].body);
});
