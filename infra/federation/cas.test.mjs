import test from "node:test";
import assert from "node:assert/strict";
import { validatedUser } from "./cas.mjs";
test("CAS validation fails closed for ambiguous or unknown grants", () => {
  const ok = { authenticationSuccess: { user: "alice" } };
  assert.equal(validatedUser({ serviceResponse: ok }), "alice");
  for (const response of [
    { ...ok, authenticationFailure: { code: "INVALID_TICKET" } },
    { authenticationSuccess: { user: "admin" } },
    { authenticationSuccess: { user: ["alice"] } },
    {},
  ]) {
    assert.equal(validatedUser({ serviceResponse: response }), null);
  }
});
