import { test } from "node:test";
import assert from "node:assert/strict";
import { localOracle } from "../packages/contracts/local-oracle.js";
test("pod and Compose only use the configured local Oracle service", () => {
  assert.equal(localOracle(undefined), "127.0.0.1:15317/FREEPDB1");
  assert.equal(
    localOracle("127.0.0.1:1521/FREEPDB1"),
    "127.0.0.1:1521/FREEPDB1",
  );
  assert.throws(() => localOracle("db.example:1521/FREEPDB1"));
});
