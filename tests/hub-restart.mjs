import assert from "node:assert/strict";
import db from "oracledb";
import {
  processDelivery,
  replayStored,
} from "../dist/apps/api/media/delivery-store.js";
const { PP_DB_CONNECT, STREAM_PASS, HOOK_RUN, PP_PROOF } = process.env;
assert.equal(PP_PROOF, "1");
assert.equal(PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
assert.ok(HOOK_RUN);
const phase = process.argv[2];
assert.ok(
  ["retry", "dlq", "replay", "offline", "rollback", "sent", "check"].includes(
    phase,
  ),
);
const c = await db.getConnection({
  user: "PP_STREAM",
  password: STREAM_PASS,
  connectString: PP_DB_CONNECT,
});
try {
  for (const source of ["A", "B"]) {
    const key = { source, eventId: HOOK_RUN };
    let now = Date.now();
    const attempt = async (result) => {
      const step = await processDelivery(
        c,
        key,
        async (event) => {
          assert.deepEqual(event, { ...key, resource: HOOK_RUN, version: 2 });
          return { result, retryAfter: result === 429 ? "60" : undefined };
        },
        now,
      );
      assert.ok(step);
      now = step.nextAt ?? now;
      return step;
    };
    if (phase === "retry") {
      assert.equal((await attempt("timeout")).state, "retry");
    } else if (phase === "dlq") {
      now += 10000;
      for (let i = 2; i <= 8; i++) {
        const step = await attempt(503);
        assert.equal(step.attempt, i);
        assert.equal(step.state, i === 8 ? "dlq" : "retry");
      }
    } else if (phase === "replay") {
      const audit = await replayStored(c, key, "qa", "recovered", now);
      assert.equal(audit.priorAttempts, 8);
    } else if (phase === "offline") {
      const first = now;
      const fallback = await attempt(429);
      assert.equal(fallback.attempt, 1);
      assert.equal(fallback.state, "retry");
      assert.ok(fallback.nextAt > first + 60000);
    } else if (phase === "rollback") {
      assert.equal(await processDelivery(c, key, assert.fail, now), null);
      now += 70000;
      const second = await attempt(503);
      assert.equal(second.state, "retry");
      assert.equal(second.attempt, 2);
    } else if (phase === "sent") {
      now += 90000;
      assert.equal((await attempt(204)).state, "sent");
    } else {
      assert.equal(await processDelivery(c, key, assert.fail, now), null);
      assert.deepEqual(
        (
          await c.execute(
            "select actor,reason,prior_attempts,delivery_state,attempts from hook_replay join hook_delivery using(source_id,event_id) where source_id=:source and event_id=:eventId",
            key,
          )
        ).rows,
        [["qa", "recovered", 8, "sent", 3]],
      );
    }
    console.log(source, HOOK_RUN, phase, "OK");
  }
} finally {
  await c.close();
}
