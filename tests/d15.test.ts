import test from "node:test";
import assert from "node:assert/strict";
import { localOracle } from "../packages/contracts/local-oracle.js";
import * as contract from "../packages/contracts/break.js";
test("pod database is restricted to local Ads and Stream pods", (t) => {
  const address = "pp-oracle:1521/FREEPDB1";
  for (const [bind, profile, service, allowed] of [
    ["1", "local", "ads", true],
    ["1", "local", "stream", true],
    ["1", "local", "hub", false],
    ["0", "local", "stream", false],
    ["1", "production", "ads", false],
  ] as const) {
    const env = {
      ...process.env,
      PP_BIND_POD: bind,
      PP_PROFILE: profile,
      PP_SERVICE: service,
    };
    t.mock.property(process, "env", env);
    if (allowed) assert.equal(localOracle(address), address);
    else assert.throws(() => localOracle(address));
    assert.throws(() => localOracle("other:1521/FREEPDB1"));
    t.mock.restoreAll();
  }
});
test("accept media only for a complete v1 decision", () => {
  const valid = {
    fill: true,
    campaign: crypto.randomUUID(),
    spot: crypto.randomUUID(),
    version: 1,
  };
  assert.equal(typeof contract.isFill, "function");
  assert.ok(contract.isFill(valid));
  for (const item of [
    null,
    {},
    { fill: true },
    { fill: false },
    { ...valid, version: 0 },
    { ...valid, spot: "bad" },
    { ...valid, campaign: 1 },
    { ...valid, version: 1.2 },
  ])
    assert.equal(contract.isFill(item), false);
});
import { BreakIssuer } from "../apps/api/stream/break.js";
test("three breaks share one playback and distinct occurrences", (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    ISSUER_KEY: "a".repeat(64),
  });
  const session = crypto.randomUUID();
  const contexts = ["pre-roll", "mid-roll", "post-roll"].map(
    (placement) =>
      new BreakIssuer().issue({ vp9: true, placement, session }).context,
  );
  assert.ok(contexts.every((c) => c.session === session));
  assert.equal(new Set(contexts.map((c) => c.occurrence)).size, 3);
  assert.throws(() => new BreakIssuer().issue({ vp9: true, session: "wrong" }));
});
