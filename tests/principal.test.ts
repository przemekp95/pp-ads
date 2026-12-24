import { test } from "node:test";
import assert from "node:assert/strict";
import { mapClaims } from "../apps/api/ads/principal.js";
import { advance } from "../apps/api/ads/house-rules.js";
import type { House } from "../packages/contracts/house.js";
const claims = {
  sub: "test",
  azp: "pp-panel",
  tenant_id: "pp-solutions",
  typ: "Bearer",
  realm_access: { roles: ["author"] },
};
test("reject unrelated tenant, ambiguous grant, other client and changed role self-approval", () => {
  const a = mapClaims(claims);
  assert.equal(a.role, "author");
  for (const bad of [
    { tenant_id: "other" },
    { azp: "other" },
    { sub: "" },
    { realm_access: { roles: [] } },
    { realm_access: { roles: ["author", "reviewer"] } },
  ])
    assert.throws(() => mapClaims({ ...claims, ...bad }));
  const r = mapClaims({ ...claims, realm_access: { roles: ["reviewer"] } });
  const draft = {
    author: a.id,
    status: "draft",
    spot: "spot",
    version: 1,
  } as House;
  assert.throws(() => advance(draft, "approve", r.role, undefined, r.id));
});
