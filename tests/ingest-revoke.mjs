import assert from "node:assert/strict";
import {
  identify,
  access,
  mediaTx,
} from "../dist/apps/api/media/media-auth.js";
import { IngestController } from "../dist/apps/api/media/ingest.js";
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const admin = `Bearer ${process.env.MEDIA_ADMIN_TOKEN}`;
const operator = identify(`Bearer ${process.env.MEDIA_OPERATOR_TOKEN}`);
const api = new IngestController();
const role = (enabled) => api.role(admin, { enabled });
try {
  await role(true);
  const start = await mediaTx((c) => access(c, operator));
  await role(false);
  await assert.rejects(
    mediaTx((c) => access(c, operator, true)),
    { status: 403 },
  );
  await role(true);
  const finish = await mediaTx((c) => access(c, operator, true));
  assert.equal(finish, start + 2);
  console.log("Revoke and re-grant invalidate the initial revision");
} finally {
  await role(false);
}
