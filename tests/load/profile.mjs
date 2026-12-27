import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export function checkProfile(metrics) {
  const cycles = metrics.iterations.count;
  assert.ok(
    cycles === 20 || cycles === 21,
    "expected 2 cycles/s for 10 seconds",
  );
  assert.equal(metrics.valid_decisions.value, 1);
  assert.equal(metrics.valid_decisions.passes, cycles);
  assert.equal(metrics.dropped_iterations.count, 0);
  assert.equal(metrics.http_req_failed.value, 0);
  assert.equal(metrics.http_reqs.count, cycles * 2);
  const p95 = metrics.http_req_duration["p(95)"];
  assert.ok(Number.isFinite(p95) && p95 >= 0);
  return { cycles, requests: cycles * 2, p95 };
}

if (import.meta.main) {
  const result = checkProfile(
    JSON.parse(readFileSync(process.argv[2], "utf8")).metrics,
  );
  console.log(JSON.stringify(result));
}
