import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import db from "oracledb";
import { draft } from "../dist/tests/media-library-fixture.js";
const origin = "http://127.0.0.1:4318",
  title = randomUUID();
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
async function call(actor, path, data, expected = 201, encoding = "identity") {
  const token = process.env[`MEDIA_${actor}_TOKEN`];
  assert.ok(token);
  const start = performance.now();
  const response = await fetch(`${origin}/api/v1/media/${path}`, {
    method: "POST",
    headers: {
      origin,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "accept-encoding": encoding,
    },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, expected, `${actor} ${path}`);
  const result = await response.json();
  if (path === "authorize" && expected === 201)
    console.log(
      encoding,
      response.headers.get("content-encoding") ?? "identity",
      response.headers.get("content-length"),
      performance.now() - start,
    );
  return result;
}
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString: process.env.PP_DB_CONNECT,
});
try {
  const rows = (
    await c.execute(
      "select ingest_id,digest from media_ingest where verdict='accepted' and length(ingest_id)=32 order by ingest_id fetch first 2 rows only",
    )
  ).rows;
  assert.equal(rows.length, 2);
  const [bad] = (
    await c.execute(
      "select ingest_id from media_ingest where verdict='quarantine' and length(ingest_id)=32 fetch first row only",
    )
  ).rows;
  const data = JSON.parse(
    JSON.stringify(draft()).replaceAll("pp/film/", `pp/${title}/`),
  );
  data.rights.from = "2020-01-01";
  data.rights.until = "2099-01-01";
  data.source.sha256 = rows[0][1];
  data.artwork.sha256 = createHash("sha256")
    .update(await readFile(".local/media/cover.jpg"))
    .digest("hex");
  data.tracks = [];
  data.bundle.files = [data.source.id, data.artwork.id];
  const scope = { territory: "PL", device: "web", mode: "vod", avod: true };
  const params = { title, version: 1 };
  const auth = (patch = {}, expected = 403, encoding) =>
    call(
      "ADMIN",
      "authorize",
      { ...params, ...scope, ...patch },
      expected,
      encoding,
    );
  const first = { title, base: 0, data, sourceId: rows[0][0], ...scope };
  await call("OPERATOR", "draft", first, 403);
  await call("EDITOR", "draft", { ...first, sourceId: bad[0] }, 403);
  await call(
    "EDITOR",
    "draft",
    { ...first, data: { ...data, rights: null } },
    400,
  );
  await call("EDITOR", "draft", first);
  await call("EDITOR", "draft", first, 409);
  await auth();
  const review = (role, approve = true) =>
    call(role, "review", { ...params, approve });
  for (const role of ["TECH", "LEGAL", "EDITOR"]) await review(role);
  await auth({}, 201);
  for (const role of ["TECH", "LEGAL", "EDITOR"]) {
    await review(role, false);
    await auth();
    await review(role);
  }
  await auth({}, 201, "gzip");
  for (const patch of [
    { territory: "DE" },
    { mode: "live" },
    { device: "tv" },
    { avod: false },
  ])
    await auth(patch);
  await call(
    "EDITOR",
    "draft",
    { ...first, base: 1, sourceId: rows[1][0] },
    403,
  );
  data.source.sha256 = rows[1][1];
  await call("EDITOR", "draft", { ...first, base: 1, sourceId: rows[1][0] });
  await auth();
  params.version = 2;
  await auth();
  data.rights.until = "2021-01-01";
  await call("EDITOR", "draft", { ...first, base: 2, sourceId: rows[1][0] });
  params.version = 3;
  for (const role of ["TECH", "LEGAL", "EDITOR"]) await review(role);
  await auth();
  const audit = (
    await c.execute(
      "select revision_no,actor,approved from media_review_log where publisher_id='pp' and title_id=:title order by seq",
      { title },
    )
  ).rows;
  assert.equal(audit.length, 12);
  console.log("approval matrix OK", JSON.stringify(audit));
} finally {
  await c.close();
}
