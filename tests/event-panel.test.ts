import test from "node:test";
import assert from "node:assert/strict";
import type db from "oracledb";
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import {
  readEvents,
  readHistory,
  replayEvent,
} from "../apps/api/ads/event-panel.js";
function fixture(rows: unknown[][] = [], rowsAffected = 1) {
  const calls: { sql: string; params: Record<string, unknown> }[] = [];
  const c = {
    async execute(sql: string, params: Record<string, unknown>) {
      calls.push({ sql, params });
      return { rows, rowsAffected };
    },
  } as unknown as db.Connection;
  return { calls, c };
}
const reviewer = {
  id: "operator",
  tenant: "firm-a",
  role: "reviewer",
} as const;
const input = { reason: "  awaria usunięta ", deadSeq: "10" };
test("one bounded tenant query for events and history regardless of volume", async () => {
  for (const size of [1, 21]) {
    const { calls, c } = fixture(
      Array.from({ length: size }, () => [
        "12",
        "dead",
        3,
        1,
        "AdCompleted",
        "abc",
      ]),
    );
    for (const result of [
      await readEvents(c, "firm-a", 0, "dead"),
      await readHistory(c, "firm-a", "12", 0),
    ]) {
      assert.equal(result.items.length, Math.min(size, 20));
      assert.equal(result.more, size > 20);
    }
    assert.equal(calls.length, 2);
    for (const { sql, params } of calls) {
      assert.equal(params.tenant, "firm-a");
      assert.match(sql, /tenant_id\s*=\s*:tenant/i);
      assert.match(sql, /fetch next 21 rows only/i);
    }
  }
});
test("replay rejects author and invalid audit data before writing", async () => {
  const { calls, c } = fixture();
  await assert.rejects(
    replayEvent(c, { ...reviewer, role: "author" }, "12", input),
    ForbiddenException,
  );
  for (const body of [
    null,
    {},
    { ...input, reason: " " },
    { ...input, reason: "a".repeat(501) },
    { ...input, deadSeq: 10 },
    { ...input, tenant: "other" },
  ])
    await assert.rejects(
      replayEvent(c, reviewer, "12", body),
      BadRequestException,
    );
  assert.equal(calls.length, 0);
});
test("stale or foreign replay cannot append audit", async () => {
  const { calls, c } = fixture([], 0);
  await assert.rejects(
    replayEvent(c, reviewer, "12", input),
    ConflictException,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.tenant, "firm-a");
  assert.equal(calls[0].params.deadSeq, "10");
  assert.match(calls[0].sql, /tenant_id\s*=\s*:tenant/i);
});
test("successful replay audits server identity and trimmed reason", async () => {
  const { calls, c } = fixture();
  await replayEvent(c, reviewer, "12", input);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].params.actor, "operator");
  assert.equal(calls[1].params.reason, "awaria usunięta");
});
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EventPanel } from "../apps/admin/EventPanel.js";
test("panel initially hides event data and replay controls", () => {
  const markup = renderToStaticMarkup(
    createElement(EventPanel, {
      request: async () => {
        throw Error();
      },
    }),
  );
  assert.match(markup, /Przetwarzanie zdarzeń/);
  assert.doesNotMatch(markup, /Ponów przetwarzanie/);
});
