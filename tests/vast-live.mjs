import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { build } from "vite";
import { draft } from "../dist/tests/media-library-fixture.js";

const origin = "http://127.0.0.1:4318";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function approveSpot(video) {
  assert.equal(process.env.PP_PROOF, "1");
  assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
  async function media(role, path, body) {
    const token = process.env[`MEDIA_${role}_TOKEN`];
    assert.ok(token);
    const binary = Buffer.isBuffer(body);
    const response = await fetch(origin + "/api/v1/media/" + path, {
      method: "POST",
      redirect: "error",
      headers: {
        origin,
        authorization: "Bearer " + token,
        ...(binary
          ? { "content-type": "video/webm", "x-content-sha256": hash(body) }
          : { "content-type": "application/json" }),
      },
      body: binary ? body : JSON.stringify(body),
    });
    assert.equal(response.status, 201, path);
    return response.json();
  }
  await media("ADMIN", "role", { enabled: true });
  let source;
  try {
    source = await media("OPERATOR", "ingest", video);
  } finally {
    await media("ADMIN", "role", { enabled: false });
  }
  assert.equal(source.status, "accepted");
  assert.equal(source.durationMs, 10000);
  const title = randomUUID();
  const data = JSON.parse(
    JSON.stringify(draft()).replaceAll("pp/film/", `pp/${title}/`),
  );
  data.name = "PP Solutions";
  data.rights.from = "2020-01-01";
  data.rights.until = "2099-01-01";
  data.source.sha256 = hash(video);
  data.artwork.sha256 = hash(await readFile(".local/media/cover.jpg"));
  data.tracks = [];
  data.bundle.files = [data.source.id, data.artwork.id];
  const scope = { territory: "PL", device: "web", mode: "vod", avod: true };
  await media("EDITOR", "draft", {
    title,
    base: 0,
    data,
    sourceId: source.id,
    ...scope,
  });
  const ref = { title, version: 1 };
  for (const role of ["TECH", "LEGAL", "EDITOR"])
    await media(role, "review", { ...ref, approve: true });
  const grant = await media("ADMIN", "authorize", { ...ref, ...scope });
  assert.equal(grant.digest, hash(video));
  assert.equal(grant.sourceId, source.id);
  return grant.digest;
}

export async function playXml(signed, selected, digest) {
  const bundle = await build({
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: "packages/contracts/vast.ts",
        name: "profile",
        formats: ["iife"],
      },
    },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/sandbox", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<video muted></video>",
      }),
    );
    await page.goto(origin + "/sandbox");
    await page.addScriptTag({ content: bundle[0].output[0].code });
    const result = await page.evaluate(
      async ({ signed, selected }) => {
        const post = {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(signed),
          redirect: "error",
        };
        async function xml(path, options) {
          const r = await fetch("/api/v1/" + path, options);
          if (
            !r.ok ||
            r.headers.get("content-type")?.split(";")[0] !==
              "application/xml" ||
            r.headers.get("cache-control") !== "no-store"
          )
            throw Error(path);
          return r.text();
        }
        const schedule = await xml("stream/vmap");
        const mid = window.profile.parseVmap(schedule, 90).midSeconds;
        const ad = await xml("decisions/vast", post);
        const info = window.profile.parseVast(ad, location.origin, {
          occurrence: signed.context.occurrence,
          selected,
        });
        const response = await fetch(info.media, post);
        if (!response.ok) throw Error("media");
        const blob = await response.blob();
        const sha = new Uint8Array(
          await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
        ).toHex();
        const player = document.querySelector("video");
        player.src = URL.createObjectURL(blob);
        const frame = new Promise((resolve) =>
          player.requestVideoFrameCallback(() => resolve(true)),
        );
        await player.play();
        await Promise.race([
          frame,
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("No frame")), 5000),
          ),
        ]);
        player.pause();
        URL.revokeObjectURL(player.src);
        return {
          ad,
          schedule,
          mid,
          sha,
          dimensions: [player.videoWidth, player.videoHeight, player.duration],
        };
      },
      { signed, selected },
    );
    assert.equal(result.mid, 45);
    assert.equal(result.sha, digest);
    assert.deepEqual(result.dimensions, [960, 540, 10]);
    await writeFile(".local/vast.xml", result.ad, { mode: 0o600 });
    await writeFile(".local/vmap.xml", result.schedule, { mode: 0o600 });
    console.log(
      "M.3 → v1 XML → Chromium",
      browser.version(),
      result.dimensions,
      "first frame, SHA-256",
      digest,
    );
  } finally {
    await browser.close();
  }
}
