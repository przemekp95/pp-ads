import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authenticate } from "../apps/api/media/webhook-auth.js";

const key = "x".repeat(32);
const event = { id: "e1", resource: "clip", version: 2 };
function request(time = 1000, data: unknown = event) {
  const rawBody = Buffer.from(JSON.stringify(data));
  const signature = createHmac("sha256", key)
    .update(`A.${time}.`)
    .update(rawBody)
    .digest("hex");
  return {
    rawBody,
    headers: { "x-hook-time": String(time), "x-hook-signature": signature },
  };
}
test("authenticate original bytes, source and fresh timestamp", () => {
  const req = request();
  assert.deepEqual(authenticate("A", req, key, 1000), event);
  for (const invalid of [
    request(699),
    request(1301),
    { ...req, rawBody: Buffer.concat([req.rawBody, Buffer.from(" ")]) },
    { ...req, headers: {} },
  ])
    assert.throws(() => authenticate("A", invalid, key, 1000), { status: 401 });
  for (const source of ["B", "C"])
    assert.throws(() => authenticate(source, req, key, 1000), { status: 401 });
  assert.throws(() => authenticate("A", req, undefined, 1000), { status: 401 });
});
test("reject malformed signed notifications", () => {
  for (const data of [
    null,
    { ...event, version: 0 },
    { ...event, version: 1.2 },
    { ...event, id: " " },
    { ...event, resource: "../other" },
    { ...event, extra: true },
  ])
    assert.throws(() => authenticate("A", request(1000, data), key, 1000), {
      status: 400,
    });
});
import { applyHook } from "../apps/api/media/webhook-store.js";
test("one publication per newer resource version, durable retry and collision distinguished", async () => {
  const actions: string[] = [];
  const store = {
    claim: async () => "new" as const,
    advance: async () => true,
    publish: async () => {
      actions.push("publish");
    },
    markStale: async () => {
      actions.push("stale");
    },
    commit: async () => {
      actions.push("commit");
    },
  };
  assert.equal(await applyHook(store), "applied");
  assert.deepEqual(actions, ["publish", "commit"]);
  actions.length = 0;
  assert.equal(
    await applyHook({ ...store, advance: async () => false }),
    "stale",
  );
  assert.deepEqual(actions, ["stale", "commit"]);
  actions.length = 0;
  assert.equal(
    await applyHook({ ...store, claim: async () => "duplicate" }),
    "duplicate",
  );
  await assert.rejects(applyHook({ ...store, claim: async () => "conflict" }), {
    status: 409,
  });
  assert.deepEqual(actions, []);
  await assert.rejects(
    applyHook({
      ...store,
      publish: async () => {
        throw Error("outbox");
      },
    }),
    /outbox/,
  );
  assert.deepEqual(actions, []);
  await assert.rejects(
    applyHook({
      ...store,
      commit: async () => {
        throw Error("commit");
      },
    }),
    /commit/,
  );
});
