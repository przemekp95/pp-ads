import test from "node:test";
import assert from "node:assert/strict";
import db from "oracledb";
import { lockedTime } from "../apps/api/ads/clock.js";
import { withConnection } from "../apps/api/ads/db.js";
import { eventMetrics } from "../apps/api/ads/event-monitor.js";

test("checkout excludes callback and lock failures retain their duration", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const timeout = Object.assign(new Error("private"), { errorNum: 30006 });
  t.mock.method(db, "getConnection", async () => {
    now += 50;
    return {
      execute: async () => {
        now += 1000;
        throw timeout;
      },
      close: async () => {},
    };
  });
  await assert.rejects(
    withConnection((c) => lockedTime(c, "private", 1)),
    timeout,
  );
  const metrics = await eventMetrics(async () => [0, 0, 0, 0, 0, 0]);
  assert.match(metrics, /pp_ads_checkout_seconds_sum 0\.05\n/);
  assert.match(metrics, /pp_ads_campaign_lock_seconds_sum 1\n/);
  assert.match(
    metrics,
    /pp_ads_campaign_lock_seconds_bucket\{le="0\.15"\} 0\n/,
  );
  assert.match(metrics, /pp_ads_campaign_lock_seconds_bucket\{le="1"\} 1\n/);
  assert.match(metrics, /pp_ads_campaign_lock_errors_total 1\n/);
  assert.doesNotMatch(metrics, /private/);
});

test("failed commit preserves error, closes once and records commit time", async (t) => {
  const { transaction } = await import("../apps/api/ads/db.js");
  let now = 0,
    closed = 0;
  const failure = Error("sensitive");
  t.mock.method(performance, "now", () => now);
  t.mock.method(db, "getConnection", async () => ({
    commit: async () => {
      now += 400;
      throw failure;
    },
    close: async () => {
      closed++;
    },
  }));
  await assert.rejects(
    transaction(async () => {
      now += 1000;
    }),
    failure,
  );
  assert.equal(closed, 1);
  const result = await eventMetrics(async () => [0, 0, 0, 0, 0, 0]);
  assert.match(result, /pp_ads_commit_seconds_sum 0\.4\n/);
  assert.match(result, /pp_ads_commit_errors_total 1\n/);
  assert.doesNotMatch(result, /sensitive/);
});
