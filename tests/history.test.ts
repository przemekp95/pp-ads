import assert from "node:assert/strict";
import test from "node:test";
import { createHttp } from "../apps/api/main.js";

test("history rejects advertising identifiers and invalid progress before checkout", async (t) => {
  t.mock.property(process, "env", { ...process.env, PP_PROFILE: "local" });
  const app = await createHttp("stream");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const valid = { revision: 0, positionMs: 15000, device: crypto.randomUUID() };
  for (const body of [
    { ...valid, adId: "a" },
    { ...valid, positionMs: -1 },
    { ...valid, revision: 0.1 },
    { ...valid, device: "A" },
    {},
  ]) {
    const response = await fetch(`${origin}/api/v1/stream/history/orbita`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
  }
});
test("player resumes, saves program time on interval and pause, and stops after deletion", async (t) => {
  const { trackHistory } = await import("../apps/admin/stream/history.js");
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    readyState: 1,
    duration: 90,
    paused: false,
  });
  const sent: unknown[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, opts: RequestInit) => {
      if (opts?.body) sent.push(JSON.parse(String(opts.body)));
      return Response.json({ revision: sent.length + 1, positionMs: 17000 });
    },
  );
  const id = crypto.randomUUID();
  const control = trackHistory(video as HTMLVideoElement, "orbita", id);
  await control.ready;
  assert.equal(video.currentTime, 17);
  video.currentTime = 31.9;
  video.dispatchEvent(new Event("timeupdate"));
  assert.deepEqual(sent, []);
  video.currentTime = 32;
  video.dispatchEvent(new Event("timeupdate"));
  video.currentTime = 33.5;
  video.dispatchEvent(new Event("pause"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [
    { revision: 1, device: id, positionMs: 32000 },
    { revision: 2, device: id, positionMs: 33500 },
  ]);
  await control.remove();
  video.dispatchEvent(new Event("pause"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], { revision: 3, positionMs: null });
  control.stop();
});
