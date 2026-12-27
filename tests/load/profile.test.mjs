import test from "node:test";
import assert from "node:assert/strict";
import { checkProfile } from "./profile.mjs";
const metrics = {
  iterations: { count: 20 },
  valid_decisions: { value: 1, passes: 20 },
  dropped_iterations: { count: 0 },
  http_req_failed: { value: 0 },
  http_reqs: { count: 40 },
  http_req_duration: { "p(95)": 13 },
};
test("local smoke accepts the full ten-second run including the endpoint iteration", () => {
  assert.equal(checkProfile(metrics).cycles, 20);
  assert.equal(
    checkProfile({
      ...metrics,
      iterations: { count: 21 },
      valid_decisions: { value: 1, passes: 21 },
      http_reqs: { count: 42 },
    }).cycles,
    21,
  );
});
test("reject empty, partial, missing and failed measurement evidence", () => {
  for (const bad of [
    { iterations: { count: 0 } },
    {
      iterations: { count: 19 },
      valid_decisions: { value: 1, passes: 19 },
      http_reqs: { count: 38 },
    },
    { dropped_iterations: undefined },
    { dropped_iterations: { count: 1 } },
    { http_reqs: { count: 39 } },
    { http_req_failed: { value: 0.1 } },
    { valid_decisions: { value: 0.9, passes: 20 } },
    { valid_decisions: { value: 1, passes: 19 } },
    { http_req_duration: {} },
  ])
    assert.throws(() => checkProfile({ ...metrics, ...bad }));
});
