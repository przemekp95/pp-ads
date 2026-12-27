import test from "node:test";
import assert from "node:assert/strict";
import {
  processDelivery,
  replayStored,
} from "../apps/api/media/delivery-store.js";
import type db from "oracledb";

test("unreadable route blocks dispatch and replay before any side effect", async () => {
  process.env.PP_PROFILE = "local";
  process.env.PP_HUB_ROUTE = ".local/absent-hub-route";
  let effects = 0;
  let commits = 0;
  const c = {
    execute: async (sql: string) => ({
      rows: [sql.includes("hook_outbox") ? ["r", 1] : ["dlq", 8, null]],
    }),
    commit: async () => {
      commits++;
    },
    rollback: async () => {},
  } as unknown as db.Connection;
  const key = { source: "A" as const, eventId: "e" };
  await assert.rejects(
    processDelivery(c, key, async () => {
      effects++;
      return { result: 200 };
    }),
    /ENOENT/,
  );
  await assert.rejects(replayStored(c, key, "op", "fixed"), /ENOENT/);
  assert.equal(effects, 0);
  assert.equal(commits, 0);
});
import { randomUUID } from "node:crypto";
import { rm, writeFile, mkdir } from "node:fs/promises";
test("retain 204, Retry-After and attempt cap when Hub fails after send", async (t) => {
  await mkdir(".local", { recursive: true });
  const file = ".local/policy-" + randomUUID();
  await writeFile(file, "java", { flag: "wx" });
  t.after(() => rm(file, { force: true }));
  process.env.PP_PROFILE = "local";
  process.env.PP_HUB_ROUTE = file;
  const events: string[] = [];
  t.mock.method(console, "warn", (message: string) => events.push(message));
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("sensitive details");
  });
  for (const [result, attempt, state] of [
    [204, 1, "sent"],
    [429, 1, "retry"],
    [503, 8, "dlq"],
  ] as const) {
    let commits = 0;
    const c = {
      execute: async (sql: string) => ({
        rows: sql.includes("hook_outbox")
          ? [["r", 1]]
          : attempt === 8
            ? [["retry", 7, 1]]
            : [],
      }),
      commit: async () => {
        commits++;
      },
      rollback: async () => {},
    } as unknown as db.Connection;
    const step = await processDelivery(
      c,
      { source: "A", eventId: "private" },
      async () => ({ result, retryAfter: "5" }),
      1000,
    );
    assert.equal(step?.state, state);
    assert.equal(step?.attempt, attempt);
    if (result === 429) assert.ok(step?.nextAt && step.nextAt > 6000);
    assert.equal(commits, 1);
  }
  assert.equal(events.length, 3);
  assert.doesNotMatch(events.join(""), /private|sensitive/);
});
