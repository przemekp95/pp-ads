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
      "select ingest_id,digest from media_ingest where verdict='quarantine' and length(ingest_id)=32 fetch first row only",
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
  const matrix = [];
  const authorize = (expected, encoding) =>
    call("ADMIN", "authorize", { ...params, ...scope }, expected, encoding);
  async function denied(reason, patch = {}) {
    const input = { ...params, ...scope, ...patch };
    await call("ADMIN", "authorize", input, 403);
    await call("ADMIN", "publish", input, 403);
    await checkRelease([]);
    matrix.push([params.version, reason, 403]);
  }
  async function checkRelease(expected) {
    const result = await c.execute(
      "select revision_no from media_release where publisher_id='pp' and title_id=:title",
      { title },
    );
    assert.deepEqual(result.rows, expected);
  }
  const first = { title, base: 0, data, sourceId: rows[0][0], ...scope };
  await call("OPERATOR", "draft", first, 403);
  // Match the stored digest so only the quarantine verdict disqualifies this source.
  await call(
    "EDITOR",
    "draft",
    {
      ...first,
      sourceId: bad[0],
      data: { ...data, source: { ...data.source, sha256: bad[1] } },
    },
    403,
  );
  await call(
    "EDITOR",
    "draft",
    { ...first, data: { ...data, rights: null } },
    400,
  );
  await call("EDITOR", "draft", first);
  await call("EDITOR", "draft", first, 409);
  await denied("no approvals");
  const review = (role, approve = true) =>
    call(role, "review", { ...params, approve });
  const roles = ["TECH", "LEGAL", "EDITOR"];
  for (const role of roles) await review(role);
  await authorize(201);
  for (const role of roles) {
    await review(role, false);
    await denied("missing " + role);
    await review(role);
  }
  await authorize(201, "gzip");
  for (const patch of [
    { territory: "DE" },
    { mode: "live" },
    { device: "tv" },
    { avod: false },
  ])
    await denied("mismatched " + Object.keys(patch)[0], patch);
  await call(
    "EDITOR",
    "draft",
    { ...first, base: 1, sourceId: rows[1][0] },
    403,
  );
  data.source.sha256 = rows[1][1];
  await call("EDITOR", "draft", { ...first, base: 1, sourceId: rows[1][0] });
  await denied("superseded");
  params.version = 2;
  await denied("new source");
  const flags = await c.execute(
    "select tech_ok,legal_ok,editor_ok from media_gate where publisher_id='pp' and title_id=:title and revision_no=2",
    { title },
  );
  assert.deepEqual(flags.rows, [[0, 0, 0]]);
  for (const role of roles) await review(role);
  await authorize(201);
  const grant = { ...params, ...scope };
  await call("EDITOR", "publish", grant, 403);
  await checkRelease([]);
  const published = await call("ADMIN", "publish", grant);
  assert.deepEqual(published, { title, version: 2, digest: rows[1][1] });
  await checkRelease([[2]]);
  matrix.push([2, "approved", 201]);
  await review("LEGAL", false);
  await denied("revoked after publication");

  for (const [reason, from, until] of [
    ["expired", "2020-01-01", "2021-01-01"],
    ["future", "2098-01-01", "2099-01-01"],
  ]) {
    Object.assign(data.rights, { from, until });
    await call("EDITOR", "draft", {
      ...first,
      base: params.version,
      sourceId: rows[1][0],
    });
    params.version++;
    for (const role of roles) await review(role);
    await denied(reason);
  }
  const audit = (
    await c.execute(
      "select revision_no,actor,approved from media_review_log where publisher_id='pp' and title_id=:title order by seq",
      { title },
    )
  ).rows;
  const releases = await c.execute(
    "select revision_no,operation from media_release_log where publisher_id='pp' and title_id=:title order by seq",
    { title },
  );
  assert.deepEqual(releases.rows, [
    [2, "publish"],
    [2, "withdraw"],
  ]);
  const approvals = (v) =>
    ["tech", "legal", "editor"].map((actor) => [v, actor, 1]);
  assert.deepEqual(audit, [
    ...approvals(1),
    [1, "tech", 0],
    [1, "tech", 1],
    [1, "legal", 0],
    [1, "legal", 1],
    [1, "editor", 0],
    [1, "editor", 1],
    ...approvals(2),
    [2, "legal", 0],
    ...approvals(3),
    ...approvals(4),
  ]);
  console.log("publication matrix", JSON.stringify(matrix));
  console.log("release history", JSON.stringify(releases.rows));
  console.log("approval matrix OK", JSON.stringify(audit));
} finally {
  await c.close();
}
