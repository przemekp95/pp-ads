import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { SessionController } from "../apps/api/stream/session.ts";
import { createHlsSpot, getSegment } from "../apps/api/stream/hls.ts";
import { verify } from "../packages/contracts/sign.ts";

test("300 synthetic placement cases against the session controller (simulated Ads)", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const controller = new SessionController();
  const source = await readFile(".local/media/spot.webm");
  const other = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=960x540:r=24:d=10",
    "-c:v",
    "libvpx-vp9",
    "-threads",
    "2",
    "-deadline",
    "realtime",
    "-f",
    "webm",
    "pipe:1",
  ]);
  let target, selected;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const data = JSON.parse(options.body);
    const ctx = verify(data, process.env.ISSUER_KEY, Date.now());
    if (url.endsWith("/media"))
      return new Response(selected, {
        headers: { "content-type": "video/webm" },
      });
    calls++;
    return Response.json(
      ctx.placement === target
        ? { fill: true, campaign: randomUUID(), spot: randomUUID(), version: 1 }
        : { fill: false },
    );
  });
  const seen = new Set();
  const variants = (m) =>
    m
      .split("\n")
      .filter((l) => l.startsWith("/cmaf/"))
      .map((url) => getSegment(url.split("/").at(-1)).toString());
  const parts = (m) => m.split("\n").filter((l) => l.startsWith("/hls/"));
  const movie = variants(await controller.film()).map(parts);
  const expected = new Map();
  for (const ad of [source, other])
    expected.set(ad, variants(await createHlsSpot(ad)).map(parts));
  assert.notDeepEqual(expected.get(source), expected.get(other));
  await mkdir(".local", { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(".local/ssai-proof-");
  const rows = [];
  for (const [position, offset] of [
    ["pre", 0],
    ["mid", 6],
    ["post", 12],
  ]) {
    target = position + "-roll";
    for (let i = 0; i < 100; i++) {
      selected = i % 2 ? source : other;
      const response = await controller.assemble({});
      assert.equal(response.breaks.length, 1);
      const slot = response.breaks[0];
      assert.equal(slot.position, position);
      assert.equal(slot.start, offset);
      assert.equal(slot.end, offset + 10);
      assert.equal(slot.signed.context.ssaiOffset, offset);
      assert.equal(
        slot.signed.context.expires,
        response.startedAt + 120000 + offset * 1000,
      );
      assert.equal(controller.verify(response).valid, true);
      assert.throws(() => controller.verify({ ...response, breaks: [] }));
      assert.throws(() =>
        verify(
          slot.signed,
          process.env.ISSUER_KEY,
          slot.signed.context.expires,
        ),
      );
      const lists = variants(response.playlist);
      assert.equal(lists.length, 2);
      for (const [quality, text] of lists.entries()) {
        const first = offset / 2;
        const film = movie[quality];
        assert.deepEqual(parts(text), [
          ...film.slice(0, first),
          ...expected.get(selected)[quality],
          ...film.slice(first),
        ]);
        assert.ok(text.endsWith("#EXT-X-ENDLIST\n"));
      }
      if (i < 2) {
        await writeFile(`${dir}/${position}-${i}.m3u8`, response.playlist);
        for (const [quality, text] of lists.entries())
          await writeFile(`${dir}/${position}-${i}-${quality}.m3u8`, text);
      }
      rows.push({
        position,
        index: i,
        creative: i % 2,
        start: slot.start,
        end: slot.end,
        deadlineMs: slot.signed.context.expires - response.startedAt,
        variants: lists.length,
      });
      seen.add(response.session);
    }
  }
  assert.equal(seen.size, 300);
  assert.equal(calls, 900);
  await writeFile(dir + "/results.json", JSON.stringify(rows, null, 2));
  console.log(dir, rows.length, "verified sessions");
});
test("an unusable spot releases its hold before the next decision and adds no offset", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { context } = JSON.parse(options.body);
    if (url.endsWith("/media")) return new Response(null, { status: 404 });
    if (url.endsWith("/release")) {
      seen.push("release");
      return Response.json({ state: "released" });
    }
    seen.push(context.ssaiOffset);
    return Response.json(
      context.placement === "pre-roll"
        ? { fill: true, campaign: randomUUID(), spot: randomUUID(), version: 1 }
        : { fill: false },
    );
  });
  const controller = new SessionController();
  const response = await controller.assemble({});
  assert.deepEqual(seen, [0, "release", 6, 12]);
  assert.equal(response.playlist, await controller.film());
});
import { EventEmitter } from "node:events";
test("disconnect before delivery releases held occurrences, successful delivery keeps them", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const source = await readFile(".local/media/spot.webm");
  const releases = [];
  let connection, abortDuringMedia;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { context } = JSON.parse(options.body);
    if (url.endsWith("/media")) {
      if (abortDuringMedia) {
        connection.destroyed = true;
        connection.emit("close");
      }
      return new Response(source, {
        headers: { "content-type": "video/webm" },
      });
    }
    if (url.endsWith("/release")) {
      releases.push(context.placement);
      return Response.json({ state: "released" });
    }
    return Response.json({
      fill: true,
      campaign: randomUUID(),
      spot: randomUUID(),
      version: 1,
    });
  });
  const controller = new SessionController();
  for (const success of [true, false]) {
    connection = new EventEmitter();
    await controller.assemble({}, connection);
    connection.writableFinished = success;
    connection.emit("close");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      releases,
      success ? [] : ["pre-roll", "mid-roll", "post-roll"],
    );
  }
  releases.length = 0;
  connection = new EventEmitter();
  abortDuringMedia = true;
  await assert.rejects(controller.assemble({}, connection));
  assert.deepEqual(releases, ["pre-roll"]);
});
