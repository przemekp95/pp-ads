import test from "node:test";
import assert from "node:assert/strict";
import { check, required } from "../scripts/release-readiness.mjs";
const rev = "a".repeat(40);
const rows = () =>
  [67, 60, 80, 142, 68, 69, 70, 71, 72].map((number) => ({
    number,
    state: "CLOSED",
    stateReason: "COMPLETED",
  }));
function proof() {
  return {
    revision: rev,
    pilotPath: "p1",
    currentPath: "p1",
    openHigh: 0,
    openCritical: 0,
    deltaGrosz: 0,
    days: 30,
    records: Object.fromEntries(
      required.map((key) => [
        key,
        { owner: "test", ref: "local/" + key, passed: true },
      ]),
    ),
  };
}
test("external probes required even after local acceptance; missing and duplicate records fail closed", () => {
  const issues = rows();
  issues.pop();
  issues.push({ number: 61, state: "CLOSED", stateReason: "COMPLETED" });
  for (const reason of ["NOT_PLANNED", null]) {
    issues[3].stateReason = reason;
    assert.deepEqual(check(issues, proof(), rev).pilot, [142]);
  }
  issues.splice(3, 1);
  assert.deepEqual(check(issues, proof(), rev).pilot, [142]);
  assert.throws(() => check([...rows(), ...rows()], proof(), rev));
});
test("no release authority even with complete synthetic evidence; each omission blocks review", () => {
  assert.equal(check(rows(), proof(), rev).status, "REVIEW_ONLY");
  for (const k of required) {
    const p = proof();
    delete p.records[k];
    assert.ok(check(rows(), p, rev).missing.includes(k));
  }
  assert.equal(check(rows(), {}, rev).status, "NO-GO");
});
test("critical path change renews pilot, one grosz, 29 days, missing authorization or high severity blocks", () => {
  for (const change of [
    { revision: "b".repeat(40) },
    { currentPath: "p2" },
    { deltaGrosz: 1 },
    { deltaGrosz: -1 },
    { days: 29 },
    { openHigh: 1 },
    { openCritical: 1 },
    { days: null },
    { currentPath: null, pilotPath: null },
  ]) {
    assert.equal(check(rows(), { ...proof(), ...change }, rev).status, "NO-GO");
  }
  const p = proof();
  p.records.finance.passed = false;
  assert.ok(check(rows(), p, rev).missing.includes("finance"));
});
test("signed provider evidence cannot replace an available real adapter", () => {
  const p = proof();
  p.records.realAdapter = { owner: "test", ref: "adapter", passed: false };
  assert.equal(check(rows(), p, rev).status, "NO-GO");
});
