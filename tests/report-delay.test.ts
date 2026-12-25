import test from "node:test";
import assert from "node:assert/strict";
import { reportPause, startReporting } from "../apps/api/ads/reporting.js";

test("local reporting leaves headroom after a slow batch, capped at 30 seconds", () => {
  assert.equal(reportPause(50, false), 1950);
  assert.equal(reportPause(5000, false), 0);
  assert.equal(reportPause(100, true), 1900);
  assert.equal(reportPause(500, true), 4500);
  assert.equal(reportPause(5000, true), 30000);
});
test("stopping an active report waits for it and cancels any future tick", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const stop = startReporting(async () => {
    calls++;
    await gate;
  }, true);
  t.mock.timers.tick(10000);
  assert.equal(calls, 1);
  let done = false;
  const stopped = stop().then(() => {
    done = true;
  });
  await Promise.resolve();
  assert.equal(done, false);
  release();
  await stopped;
  t.mock.timers.tick(60000);
  assert.equal(calls, 1);
});
