import { test } from "node:test";
import assert from "node:assert/strict";
import { payload } from "./export.mjs";
const id = (n) => String(n).padStart(16, "0");
const trace = "b".repeat(32);
const root = id(7);
const rows = [
  ["stream", "server", 7],
  ["stream", "client", 1],
  ["ads", "server", 2],
  ["stream", "server", 7],
  ["stream", "client", 4],
  ["hub", "server", 5],
].map(([service, kind, parent], index) => ({
  service,
  kind,
  trace,
  parent: id(parent),
  span: id(index + 1),
  authorization: "private",
  url: "/private",
}));
const times = new Map(rows.map((e) => [e.span, [23n, 47n]]));
const build = (events = rows, clock = times) =>
  payload(trace, root, 20n, 50n, events, clock);
test("only the two measured branches are sent, with one shared root", () => {
  const body = build();
  const spans = body.resourceSpans.flatMap((g) => g.scopeSpans[0].spans);
  assert.equal(spans.length, 7);
  assert.equal(spans.filter((s) => s.parentSpanId === root).length, 2);
  assert.doesNotMatch(JSON.stringify(body), /private|authorization/);
});
test("reject incomplete timing, duplicate IDs and invalid parent links", () => {
  assert.throws(() => build(rows, new Map()));
  for (const bad of [
    { trace: "a".repeat(32) },
    { parent: id(2) },
    { span: id(1) },
    { status: "private" },
  ])
    assert.throws(() =>
      build(rows.map((e, i) => (i === 5 ? { ...e, ...bad } : e))),
    );
});
test("batch spans include only aggregate outcomes and measured times", async () => {
  const { batchPayload } = await import("./export.mjs");
  const batch = {
    kind: "outbox",
    service: "ads",
    trace,
    span: root,
    start: 1760000000000,
    end: 1760000000002,
    failed: false,
    claimed: 1,
    acked: 1,
    retried: 0,
    dead: 0,
    stale: 0,
    secret: "private",
  };
  const body = batchPayload(batch);
  assert.doesNotMatch(JSON.stringify(body), /private|secret/);
  const span = body.resourceSpans[0].scopeSpans[0].spans[0];
  assert.equal(span.kind, 5);
  assert.equal(span.endTimeUnixNano, "1760000000002000000");
  assert.throws(() => batchPayload({ ...batch, acked: "private" }));
});
