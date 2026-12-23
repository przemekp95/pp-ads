import test from "node:test";
import assert from "node:assert/strict";
import { sessions } from "./sessions.mjs";

test("verified role grants exactly one session, invalidated on logout or revocation", () => {
  const auth = sessions();
  const actor = { user: "alice", tenant: "a", role: "author" };
  for (const bad of [{ user: "bob" }, { tenant: "b" }, { role: "reviewer" }]) {
    assert.throws(() => auth.grant({ ...actor, ...bad }));
  }
  const code = auth.grant(actor);
  const sid = auth.open(code);
  assert.ok(sid);
  assert.equal(auth.open(code), undefined);
  assert.deepEqual(auth.read(sid), actor);
  auth.close(sid);
  assert.equal(auth.read(sid), undefined);
  const active = auth.open(auth.grant(actor));
  const pending = auth.grant(actor);
  auth.revoke("alice");
  assert.equal(auth.read(active), undefined);
  assert.equal(auth.open(pending), undefined);
  assert.throws(() => auth.grant(actor));
});
