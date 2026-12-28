import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const invoke = (...args) =>
  spawnSync("bash", ["scripts/showcase.sh", ...args], { encoding: "utf8" });

test("showcase rejects unknown modes before any preparation", () => {
  for (const args of [["--reset"], ["--check", "--check"], ["--show"]]) {
    const result = invoke(...args);
    assert.equal(result.status, 64);
    assert.match(result.stderr, /Usage:/);
  }
});
test("help documents the two operating modes without starting services", () => {
  const result = invoke("--help");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--check/);
  assert.match(result.stdout, /Ctrl\+C/);
  assert.equal(
    JSON.parse(readFileSync("package.json")).scripts.showcase,
    "bash scripts/showcase.sh",
  );
});
