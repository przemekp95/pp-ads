import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mock } from "node:test";
import db from "oracledb";
import { IngestController } from "../dist/apps/api/media/ingest.js";
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const admin = `Bearer ${process.env.MEDIA_ADMIN_TOKEN}`;
const operator = `Bearer ${process.env.MEDIA_OPERATOR_TOKEN}`;
const api = new IngestController();
const role = (enabled) => api.role(admin, { enabled });
const video = await readFile(".local/media/film.webm");
const hash = createHash("sha256").update(video).digest("hex");
const real = db.Connection.prototype.execute;
let intercepted = false;
try {
  await role(true);
  // After the probe, before the final role lock, commit a revoke and re-grant on another session.
  const hook = mock.method(
    db.Connection.prototype,
    "execute",
    async function (...args) {
      if (
        !intercepted &&
        args[0].includes(
          "from media_role where principal='operator' for update",
        )
      ) {
        intercepted = true;
        await role(false);
        await role(true);
      }
      return real.apply(this, args);
    },
  );
  try {
    await assert.rejects(api.ingest(operator, hash, video), { status: 403 });
    assert.equal(intercepted, true);
  } finally {
    hook.mock.restore();
  }
  console.log("Mid-request revoke and re-grant denied after probe");
} finally {
  await role(false);
  await db.getPool("media_local").close(0);
}
