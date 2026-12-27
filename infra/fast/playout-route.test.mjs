import { control } from "./control.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { change } from "./schedule.mjs";
import { playoutRoute, playoutRunning } from "./playout-route.mjs";

async function request(
  path,
  method = "GET",
  origin = "http://127.0.0.1:18921",
) {
  const response = {};
  const req = { method, url: "/playout/" + path, headers: { origin } };
  await playoutRoute(req, {
    writeHead(code) {
      response.code = code;
    },
    end(body) {
      response.body = body;
    },
  });
  return response;
}

test("operator takes one immutable snapshot and serves four tracks without panel", async (t) => {
  const prev = process.cwd();
  const dir = mkdtempSync(tmpdir() + "/channel-");
  process.chdir(dir);
  t.after(() => {
    process.chdir(prev);
    rmSync(dir, { recursive: true });
  });
  assert.equal((await request("start", "POST", "https://invalid")).code, 403);
  assert.equal((await request("start", "POST")).code, 409);
  for (let trial = 0; trial < 2; trial++) {
    const startMs = Math.ceil(Date.now() / 1000) * 1000 - 86400000 + 4000;
    change(".local/pp-tv", {
      draft: { startMs, items: [{ asset: "studio", seconds: 3600 }] },
      reason: "test",
      revision: null,
    });
    assert.equal((await request("start", "POST")).code, 202);
    assert.equal((await request("start", "POST")).code, 409);
    rmSync(".local/pp-tv/schedule.json");
    for (let i = 0; i < 100 && playoutRunning(); i++) await wait(100);
    const status = JSON.parse((await request("status")).body);
    assert.equal(status.state, "ended");
    assert.equal(status.events.length, 4);
    for (const event of status.events) {
      assert.equal(event.source, "A");
      assert.match(
        (await request(event.track + "/index.m3u8")).body.toString(),
        /#EXT-X-ENDLIST/,
      );
      assert.equal((await request(event.track + "/0.ts")).body[0], 0x47);
    }
    if (!trial) {
      await wait(6200);
      control.snapshot();
    }
  }
  assert.equal((await request("../plan.json")).code, 404);
});
