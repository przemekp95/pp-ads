import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { measure } from "./oracle-probe.mjs";
test("separates concurrent requests, retains failed phases and excludes background", async () => {
  const context = new AsyncLocalStorage();
  const driver = {
    async execute(x) {
      await Promise.resolve();
      if (!x) throw Error("rollback");
      return this === driver;
    },
  };
  measure(driver, "execute", context);
  const a = { calls: 0, sql: 0 },
    b = { calls: 0, sql: 0 };
  await Promise.all([
    context.run(a, async () => {
      assert.equal(await driver.execute(1), true);
      await assert.rejects(driver.execute(0), /rollback/);
    }),
    context.run(b, () => driver.execute(2)),
    driver.execute(3),
  ]);
  assert.equal(a.calls, 2);
  assert.equal(b.calls, 1);
  assert.ok(a.sql > 0 && b.sql > 0);
});
import { EventEmitter } from "node:events";
import { observeEnd } from "./oracle-probe.mjs";
test("finish then close and interrupted requests produce one record each", () => {
  const results = [];
  for (const complete of [true, false]) {
    const response = new EventEmitter();
    observeEnd(response, (aborted) => results.push(aborted));
    if (complete) response.emit("finish");
    response.emit("close");
  }
  assert.deepEqual(results, [false, true]);
});
