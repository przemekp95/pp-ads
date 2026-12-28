// Local opt-in HTTP integration. Requires an isolated Oracle reservation.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { mock } from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { draft } from "./media-library-fixture.ts";
import { probe } from "../apps/api/media/probe.ts";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const binary = resolve(process.env.SHAKA_PACKAGER ?? "");
assert.equal(
  sha(await readFile(binary)),
  "7a3cf35ad146fd7810b4ededab363c8a3e6121d1b2c8391f53863126186f9ee6",
);
process.env.SHAKA_PACKAGER = binary;
process.env.PP_PROFILE = "local";
assert.notEqual(process.env.PP_BIND_POD, "1");
for (const role of ["ADMIN", "EDITOR", "TECH", "LEGAL", "OPERATOR"])
  process.env[`MEDIA_${role}_TOKEN`] = randomBytes(32).toString("hex");

async function scenario(origin, source, cover) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  let cookie = "";
  async function call(path, body, role, status = 201) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`${origin}/api/v1/${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        origin,
        ...(role
          ? { authorization: `Bearer ${process.env[`MEDIA_${role}_TOKEN`]}` }
          : {}),
        ...(cookie && path.startsWith("vod/") ? { cookie } : {}),
        ...(raw
          ? { "content-type": "video/webm", "x-content-sha256": sha(source) }
          : { "content-type": "application/json" }),
      },
      body: raw ? body : JSON.stringify(body),
    });
    assert.equal(
      res.status,
      status,
      `${path.split("/").at(-1)} status ${res.status}`,
    );
    const next = res.headers.get("set-cookie");
    if (next) cookie = next.split(";")[0];
    if (status >= 400) {
      await res.body?.cancel();
      return;
    }
    if (status === 200) return Buffer.from(await res.arrayBuffer());
    return res.json();
  }
  const title = "film";
  const grant = {
    title,
    version: 1,
    device: "web",
    territory: "PL",
    mode: "vod",
    avod: true,
  };
  const ingest = await call("media/ingest", source, "ADMIN");
  assert.equal(ingest.status, "accepted");
  const id = ingest.id;
  await call("media/abr", { id }, "ADMIN");
  const data = draft();
  data.source.sha256 = sha(source);
  data.artwork.sha256 = sha(cover);
  data.tracks = [];
  data.rights = {
    ...data.rights,
    id: "pp/film/eme-rotate",
    from: "2020-01-01",
    until: "2099-01-01",
  };
  data.bundle.files = [data.source.id, data.artwork.id];
  data.bundle.rights = data.rights.id;
  await call(
    "media/draft",
    { ...grant, base: 0, data, sourceId: id },
    "EDITOR",
  );
  for (const role of ["EDITOR", "TECH", "LEGAL"])
    await call("media/review", { title, version: 1, approve: true }, role);
  await call("media/publish", grant, "ADMIN", 409);
  await call("vod/start", { title }, undefined, 403);
  await call("media/abr", { id, rotation: true }, "EDITOR", 403);
  const report = await call("media/abr", { id, rotation: true }, "ADMIN");
  assert.equal(report.periods, 2);
  await call("media/publish", grant, "ADMIN");
  const { key } = await call("media/current", { title }, "ADMIN");
  await call("media/asset", { title, key, part: "video" }, undefined, 403);
  assert.ok(
    (await call("vod/catalog", {})).items.some((item) => item.title === title),
  );
  const session = await call("vod/start", { title });
  const vod = (file, body, status) =>
    call(`vod/${session.id}/${file}`, body, undefined, status);
  const manifest = await vod("manifest.mpd", undefined, 200);
  const ids = [
    ...new Set(
      Array.from(
        manifest.toString().matchAll(/cenc:default_KID="([^"]+)"/g),
        (m) =>
          Buffer.from(m[1].replaceAll("-", ""), "hex").toString("base64url"),
      ),
    ),
  ];
  assert.equal(ids.length, 2);
  for (const [i, kid] of ids.entries()) {
    if (i) await vod("renew", {});
    const response = await vod("license", { kids: [kid] });
    assert.ok(response.keys.length === 1 && response.keys[0].kid === kid);
    assert.ok((await vod(`seg-${10 * i}-1.m4s`, undefined, 200)).length > 0);
  }
  await vod("license", { kids: ids }, 403);
  await call("media/withdraw", { title, version: 1, key }, "ADMIN");
  await call("vod/start", { title }, undefined, 403);
  await vod("renew", {}, 403);
  for (const file of ["manifest.mpd", "seg-0-1.m4s", "seg-10-1.m4s"])
    await vod(file, undefined, 403);
  for (const kid of ids) await vod("license", { kids: [kid] }, 403);
  console.log(
    "rotation: missing periods 409, publish + renew + 2 keys OK, source and all post-withdrawal reads denied",
  );
}

const base = process.cwd();
const dir = await mkdtemp(resolve(".local/rotation-"));
try {
  await mkdir(join(dir, ".local/media"), { recursive: true });
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=640x360:r=24:d=8",
      "-c:v",
      "libvpx-vp9",
      "-threads",
      "2",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-fflags",
      "+bitexact",
      "in.webm",
      "-frames:v",
      "1",
      ".local/media/cover.jpg",
    ],
    { cwd: dir },
  );
  const source = await readFile(join(dir, "in.webm"));
  const cover = await readFile(join(dir, ".local/media/cover.jpg"));
  assert.equal((await probe(source)).ok, true);
  const close = await isolatedOracle();
  try {
    const c = await db.getConnection();
    try {
      for (const name of [
        "media-library",
        "ingest",
        "editorial",
        "publication",
      ]) {
        const sql = await readFile(`scripts/${name}.sql`, "utf8");
        for (const [statement] of sql.matchAll(
          /^(?:create table if not exists|merge into)[^;]+/gim,
        ))
          await c.execute(statement.replaceAll("PP_STREAM.", ""));
      }
      await c.commit();
    } finally {
      await c.close();
    }
    mock.method(db, "createPool", async () => db.getPool());
    process.chdir(dir);
    const { createHttp } = await import("../apps/api/main.ts");
    const app = await createHttp("stream");
    try {
      await app.listen(0, "127.0.0.1");
      await scenario(await app.getUrl(), source, cover);
    } finally {
      await app.close();
    }
  } finally {
    process.chdir(base);
    await close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
