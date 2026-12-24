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
assert.equal((await role(operator, true)).status, 403);
assert.equal((await role(admin, false)).status, 201);
assert.equal((await upload(original)).status, 403);
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString,
});
const counts = { accepted: 0, quarantine: 0 };
const hashes = new Set();
try {
  assert.equal((await role(admin, true)).status, 201);
  for (let n = 0; n < 100; n++) {
    const data = Buffer.from(original);
    data.write(String(n).padStart(2, "0"), mark);
    if (n >= 90) data.fill(0, 48, 1024 + n);
    const digest = hash(data);
    hashes.add(digest);
    const reply = await upload(
      data,
      n >= 80 && n < 90 ? "0".repeat(64) : digest,
    );
    assert.equal(reply.status, 201);
    const result = await reply.json();
    assert.equal(result.status, n < 80 ? "accepted" : "quarantine");
    assert.equal(
      result.reason,
      n < 80 ? "OK" : n < 90 ? "CHECKSUM" : "INVALID_MEDIA",
    );
    assert.equal(result.sha256, digest);
    const row = (
      await c.execute(
        "select digest,verdict,reason,actor,source_data from media_ingest where ingest_id=:id",
        { id: result.id },
        { fetchInfo: { SOURCE_DATA: { type: db.BUFFER } } },
      )
    ).rows[0];
    assert.deepEqual(row.slice(0, 4), [
      digest,
      result.status,
      result.reason,
      "operator",
    ]);
    assert.equal(hash(row[4]), digest);
    counts[result.status]++;
  }
  assert.equal(hashes.size, 100);
  assert.deepEqual(counts, { accepted: 80, quarantine: 20 });
  console.log("Oracle verified bytes + hashes", counts);
} finally {
  await c.close();
  assert.equal((await role(admin, false)).status, 201);
}
assert.equal((await upload(original)).status, 403);
console.log("revoke enforced");
