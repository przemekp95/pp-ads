import test from "node:test";
import assert from "node:assert/strict";
import { isolatedOidc } from "./oidc.mjs";
import { transaction } from "./.compiled/apps/api/ads/db.js";

test("OIDC code + PKCE, role removal, cross-tenant denial, HousePanel permissions, Oracle and logout", async (t) => {
  const run = await isolatedOidc(t);
  await run("sso.mjs");
  await run("sso-panel.mjs");
  const rows = await transaction(
    async (c) =>
      (await c.execute("select tenant_id,version from house_campaign")).rows,
  );
  assert.deepEqual(rows, [["pp-solutions", 1]]);
});
