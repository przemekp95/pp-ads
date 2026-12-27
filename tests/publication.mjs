import { mock } from "node:test";
import { publish as stage } from "../dist/apps/api/media/publication.js";
import { authorize } from "../dist/apps/api/media/editorial.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import db from "oracledb";
import { chromium } from "playwright";
import { draft } from "../dist/tests/media-library-fixture.js";
const origin = "http://127.0.0.1:4318",
  title = randomUUID();
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const hash = (b) => createHash("sha256").update(b).digest("hex");
async function call(actor, path, data, expected = 201) {
  const response = await fetch(`${origin}/api/v1/media/${path}`, {
    method: "POST",
    headers: {
      origin,
      authorization: `Bearer ${process.env[`MEDIA_${actor}_TOKEN`]}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, expected, path);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}
const scope = { territory: "PL", device: "web", mode: "vod", avod: true };
const current = (status) => call("ADMIN", "current", { title }, status);
const publish = (version, status) =>
  call("ADMIN", "publish", { title, version, ...scope }, status);
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
const browser = await chromium.launch();
try {
  await current(404);
  const rows = (
    await c.execute(
      "select ingest_id,digest from media_ingest where verdict='accepted' and length(ingest_id)=32 and actor='operator' and duration_ms=10000 order by ingest_id fetch first 80 rows only",
    )
  ).rows;
  assert.equal(rows.length, 80);
  assert.equal(new Set(rows.map(([, digest]) => digest)).size, 80);
  const page = await browser.newPage();
  await page.goto(origin + "/#media");
  const cover = hash(await readFile(".local/media/cover.jpg"));
  const data = JSON.parse(
    JSON.stringify(draft()).replaceAll("pp/film/", `pp/${title}/`),
  );
  data.rights.from = "2020-01-01";
  data.rights.until = "2099-01-01";
  data.artwork.sha256 = cover;
  data.tracks = [];
  data.bundle.files = [data.source.id, data.artwork.id];
  async function prepare(
    version,
    [sourceId, digest],
    roles = ["TECH", "LEGAL", "EDITOR"],
  ) {
    data.source.sha256 = digest;
    await call("EDITOR", "draft", {
      title,
      base: version - 1,
      sourceId,
      data,
      ...scope,
    });
    for (const role of roles)
      await call(role, "review", { title, version, approve: true });
  }
  async function file(key, part, expected) {
    const r = await fetch(origin + "/api/v1/media/asset", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ title, key, part }),
    });
    assert.equal(r.status, expected);
    assert.equal(r.headers.get("cache-control"), "no-store");
    return Buffer.from(await r.arrayBuffer());
  }
  async function denied(key) {
    await file(key, "video", 403);
    await file(key, "cover", 403);
  }
  async function active(key, version) {
    const ticket = await current();
    assert.equal(ticket.version, version);
    assert.equal(ticket.digest, rows[version - 1][1]);
    assert.ok(ticket.key === key);
    assert.equal(hash(await file(key, "video", 201)), ticket.digest);
    assert.equal(hash(await file(key, "cover", 201)), cover);
  }
  let last;
  for (let i = 0; i < 80; i++) {
    const version = i + 1;
    await prepare(version, rows[i]);
    if (last) {
      const same = await current();
      assert.equal(same.version, version - 1);
      assert.equal(hash(await file(last.key, "video", 201)), rows[i - 1][1]);
    }
    if (i === 0 || i === 79) {
      const spy = mock.method(c, "execute");
      const time = performance.now();
      try {
        const granted = await authorize(c, { title, version, ...scope });
        assert.equal(granted.digest, rows[i][1]);
        console.log(
          "cost",
          version,
          spy.mock.callCount(),
          performance.now() - time,
        );
        assert.equal(spy.mock.callCount(), 2);
      } finally {
        spy.mock.restore();
        await c.rollback();
      }
    }
    if (i === 1) {
      try {
        await stage(c, { title, version, ...scope });
        await active(last.key, 1);
        // Keep the new metadata but substitute the previous video before verification.
        const tampered = await c.execute(
          `update media_copy set video=(select video from media_copy where publisher_id='pp' and title_id=:title and revision_no=1)
           where publisher_id='pp' and title_id=:title and revision_no=2`,
          { title },
        );
        assert.equal(tampered.rowsAffected, 1);
        await assert.rejects(stage(c, { title, version, ...scope }), {
          status: 409,
        });
      } finally {
        await c.rollback();
      }
      await active(last.key, 1);
      console.log("Rollback after staging confirmed");
    }
    await publish(version);
    if (i === 0) {
      const early = await current();
      const request = { title, version, key: early.key };
      await call("ADMIN", "withdraw", request);
      await publish(version);
      await call("ADMIN", "withdraw", request, 409);
      await denied(early.key);
    }
    const ticket = await current();
    assert.equal(ticket.version, version);
    assert.equal(ticket.digest, rows[i][1]);
    if (last) await denied(last.key);
    assert.equal(hash(await file(ticket.key, "cover", 201)), cover);
    const played = await page.evaluate(
      async ({ title, key }) => {
        const r = await fetch("/api/v1/media/asset", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, key, part: "video" }),
        });
        if (!r.ok) throw Error("Video unavailable");
        const blob = await r.blob();
        const video = document.createElement("video");
        video.muted = true;
        const url = URL.createObjectURL(blob);
        let timer, callback;
        try {
          document.body.prepend(video);
          video.src = url;
          const progress = await new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Error("video stalled")), 5000);
            let first;
            function frame(_, { presentedFrames, mediaTime }) {
              if (video.currentSrc !== url)
                return reject(Error("wrong source"));
              first ??= { presentedFrames, mediaTime };
              if (
                presentedFrames > first.presentedFrames + 3 &&
                mediaTime > first.mediaTime + 0.4
              ) {
                resolve({ first, last: { presentedFrames, mediaTime } });
              } else callback = video.requestVideoFrameCallback(frame);
            }
            callback = video.requestVideoFrameCallback(frame);
            video.play().catch(reject);
          });
          return {
            ...progress,
            readyState: video.readyState,
            sha: Array.from(
              new Uint8Array(
                await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
              ),
              (b) => b.toString(16).padStart(2, "0"),
            ).join(""),
          };
        } finally {
          clearTimeout(timer);
          video.cancelVideoFrameCallback(callback);
          video.pause();
          video.remove();
          video.removeAttribute("src");
          video.load();
          URL.revokeObjectURL(url);
        }
      },
      { title, key: ticket.key },
    );
    assert.ok(played.readyState >= 2);
    assert.equal(played.sha, rows[i][1]);
    last = ticket;
    console.log(
      "playback",
      JSON.stringify({
        version,
        sourceId: rows[i][0],
        video: played.sha,
        cover,
        readyState: played.readyState,
        first: played.first,
        last: played.last,
      }),
    );
  }
  await publish(79, 403);
  await call("LEGAL", "review", { title, version: 80, approve: false });
  await current(404);
  await denied(last.key);

  await publish(80, 403);
  await current(404);
  await call("LEGAL", "review", { title, version: 80, approve: true });
  await current(404);
  await denied(last.key);
  await prepare(81, rows[0], ["TECH", "EDITOR"]);
  await publish(81, 403);
  await current(404);
  await call("LEGAL", "review", { title, version: 81, approve: true });
  await publish(81);
  const restored = await current();
  assert.equal(restored.version, 81);
  assert.equal(hash(await file(restored.key, "cover", 201)), cover);
  assert.equal(hash(await file(restored.key, "video", 201)), rows[0][1]);
  await call("ADMIN", "withdraw", { title, version: 81, key: restored.key });
  await current(404);
  await denied(restored.key);
  const audit = (
    await c.execute(
      "select revision_no,actor,operation from media_release_log where publisher_id='pp' and title_id=:title order by seq",
      { title },
    )
  ).rows;
  assert.deepEqual(audit, [
    [1, "admin", "publish"],
    [1, "admin", "withdraw"],
    ...rows.map((_, i) => [i + 1, "admin", "publish"]),
    [80, "legal", "withdraw"],
    [81, "admin", "publish"],
    [81, "admin", "withdraw"],
  ]);
  console.log("switches", JSON.stringify(audit));
  console.log("80 versions, withdrawal, revocation and stale keys OK");
} finally {
  await c.close();
  await browser.close();
}
