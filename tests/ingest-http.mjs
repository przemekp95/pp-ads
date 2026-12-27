import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import db from "oracledb";
const {
  MEDIA_ADMIN_TOKEN: admin,
  MEDIA_OPERATOR_TOKEN: operator,
  PP_DB_CONNECT: connectString,
} = process.env;
assert.equal(connectString, "127.0.0.1:1521/FREEPDB1");
const origin = "http://127.0.0.1:4318";
const hash = (b) => createHash("sha256").update(b).digest("hex");
function post(user, path, body, sha) {
  return fetch(`${origin}/api/v1/media/${path}`, {
    method: "POST",
    headers: {
      origin,
      authorization: `Bearer ${user}`,
      ...(sha
        ? { "Content-Type": "video/webm", "x-content-sha256": sha }
        : { "Content-Type": "application/json" }),
    },
    body,
  });
}
const role = (user, enabled) => post(user, "role", JSON.stringify({ enabled }));
const upload = (b, digest = hash(b)) => post(operator, "ingest", b, digest);
const original = await readFile(".local/media/spot.webm");
const mark = original.indexOf("Synthetic");
assert.ok(mark > 0);
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString,
});
const counts = { accepted: 0, quarantine: 0 };
const hashes = new Set();
const packages = [];
const currentRole = async () =>
  (
    await c.execute(
      "select revision,enabled from media_role where principal='operator'",
    )
  ).rows[0];
const operatorCount = async () =>
  (await c.execute("select count(*) from media_ingest where actor='operator'"))
    .rows[0][0];
try {
  const [base] = await currentRole();
  const before = await operatorCount();
  assert.equal((await role(operator, true)).status, 403);
  assert.equal((await role(admin, false)).status, 201);
  assert.equal((await upload(original)).status, 403);

  try {
    assert.equal((await role(admin, true)).status, 201);
    const grant = base + 2;
    assert.deepEqual(await currentRole(), [grant, 1]);
    for (let n = 0; n < 100; n++) {
      const data = Buffer.from(original);
      if (n >= 90) data.fill(0, 48, 1024 + n);
      data.write(String(n).padStart(2, "0") + String(grant), mark);
      const digest = hash(data);
      hashes.add(digest);
      const expected = n >= 80 && n < 90 ? "0".repeat(64) : digest;
      const reply = await upload(data, expected);
      assert.equal(reply.status, 201);
      const result = await reply.json();
      assert.equal(result.status, n < 80 ? "accepted" : "quarantine");
      assert.equal(
        result.reason,
        n < 80 ? "OK" : n < 90 ? "CHECKSUM" : "INVALID_MEDIA",
      );
      assert.equal(result.sha256, digest);
      const durationMs = n < 80 ? 10000 : null;
      assert.equal(result.durationMs ?? null, durationMs);
      const row = (
        await c.execute(
          "select digest,verdict,reason,actor,expected_digest,duration_ms,role_revision,source_data from media_ingest where ingest_id=:id",
          { id: result.id },
          { fetchInfo: { SOURCE_DATA: { type: db.BUFFER } } },
        )
      ).rows[0];
      assert.deepEqual(row.slice(0, -1), [
        digest,
        result.status,
        result.reason,
        "operator",
        expected,
        durationMs,
        grant,
      ]);
      assert.equal(hash(row.at(-1)), digest);
      packages.push({
        id: result.id,
        sha256: digest,
        expectedSha256: expected,
        status: result.status,
        reason: result.reason,
        durationMs,
        roleRevision: grant,
      });
      counts[result.status]++;
    }
    assert.equal(hashes.size, 100);
    assert.deepEqual(counts, { accepted: 80, quarantine: 20 });
  } finally {
    assert.equal((await role(admin, false)).status, 201);
  }
  assert.deepEqual(await currentRole(), [base + 3, 0]);
  const retry = Buffer.from(original);
  retry.write("00" + String(base + 2), mark);
  assert.equal(hash(retry), packages[0].sha256);
  const retryStatus = (await upload(retry)).status;
  assert.equal(retryStatus, 403);
  assert.equal((await upload(original)).status, 403);
  assert.equal(await operatorCount(), before + 100);
  const roles = (
    await c.execute(
      "select revision,actor,principal,enabled from media_role_audit where principal='operator' and revision>:base order by revision",
      { base },
      { outFormat: db.OUT_FORMAT_OBJECT },
    )
  ).rows;
  assert.deepEqual(
    roles,
    [0, 1, 0].map((enabled, i) => ({
      REVISION: base + i + 1,
      ACTOR: "admin",
      PRINCIPAL: "operator",
      ENABLED: enabled,
    })),
  );
  console.log(
    JSON.stringify({ counts, roles, retryStatus, packages }, null, 2),
  );
} finally {
  await c.close();
}
