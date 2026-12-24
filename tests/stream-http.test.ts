import assert from "node:assert/strict";
import { once } from "node:events";
import { Agent, request } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createHttp } from "../apps/api/main.js";

test("Stream accepts a second break on the same connection across the six-second VU interval", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    ISSUER_KEY: "a".repeat(64),
  });
  const app = await createHttp("stream");
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(async () => {
    agent.destroy();
    await app.close();
  });
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  async function issue() {
    const req = request(`${origin}/api/v1/stream/break`, {
      agent,
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    req.end('{"vp9":true}');
    const [response] = await once(req, "response");
    response.resume();
    await once(response, "end");
    assert.equal(response.statusCode, 201);
    return req.reusedSocket;
  }
  assert.equal(await issue(), false);
  // 24 VUs at four starts/s, plus one scheduling slot of drift.
  await delay(6250);
  assert.equal(await issue(), true);
});
