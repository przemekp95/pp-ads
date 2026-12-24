import test from "node:test";
import assert from "node:assert/strict";
import { flows } from "./sessions.mjs";

test("provider callback and browser must match and can be consumed only once", async () => {
  const pending = flows();
  const first = pending.begin();
  const second = pending.begin();
  assert.notEqual(first.state, first.cookie);
  assert.throws(() => pending.take(first.cookie));
  assert.throws(() => pending.take(first.state));
  const returned = await pending.complete(
    second.state,
    async () => "verified-grant",
  );
  assert.throws(() => pending.take(first.cookie));
  assert.equal(pending.take(second.cookie, returned), "verified-grant");
  assert.throws(() => pending.take(second.cookie, returned));
  await assert.rejects(pending.complete(second.state, async () => "duplicate"));
});
test("failed validation burns a pending login, concurrent callbacks have one winner", async () => {
  const pending = flows();
  const failed = pending.begin();
  await assert.rejects(
    pending.complete(failed.state, async () => {
      throw Error("untrusted");
    }),
  );
  await assert.rejects(pending.complete(failed.state, async () => "grant"));
  assert.throws(() => pending.take(failed.cookie));
  const login = pending.begin();
  const results = await Promise.allSettled(
    [1, 2].map(() => pending.complete(login.state, async () => "ok")),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
});
test("opening an initiated login from a different browser grants neither browser access", async () => {
  const pending = flows();
  const { state, cookie } = pending.begin();
  const returned = await pending.complete(state, async () => "secret");
  assert.throws(() => pending.take("different-browser", returned));
  assert.throws(() => pending.take(cookie, state));
});
