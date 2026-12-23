import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fields,
  advance,
  identity,
  page,
  version,
} from "../apps/api/ads/house-rules.js";
import type { House } from "../packages/contracts/house.js";
const valid = {
  name: "PP",
  publisher: "PP Stream",
  placement: "pre",
  category: "space",
  content: "orbita",
  start: "2026-01-01T00:00:00.000Z",
  end: "2099-01-01T00:00:00.000Z",
  priority: 1,
  cpm: 2000,
  budget: 40000,
  daily: 20000,
  pace: "even",
  cap: 1,
  url: "https://pp.example/",
};
test("draft rejects injected lifecycle, invalid targeting, amount, dates and destination", () => {
  assert.deepEqual(fields(valid), valid);
  for (const bad of [
    { actor: "x" },
    { status: "approved" },
    { daily: 10000 },
    { cap: 0 },
    { end: valid.start },
    { url: "https://pp.example.invalid" },
    { publisher: " " },
    { priority: 1.2 },
    { pace: "x" },
  ])
    assert.throws(() => fields({ ...valid, ...bad }));
});
test("author and reviewer have distinct powers and transitions are ordered", () => {
  const draft: House = {
    ...fields(valid),
    id: "1",
    version: 1,
    author: "author",
    actor: "author",
    updated: valid.start,
    status: "draft",
    spot: null,
  };
  assert.throws(() => advance(draft, "approve", "reviewer"));
  const uploaded = advance(draft, "spot", "author");
  assert.throws(() => advance(uploaded, "approve", "author"));
  assert.throws(() =>
    advance({ ...uploaded, author: "reviewer" }, "approve", "reviewer"),
  );
  assert.throws(() => advance(uploaded, "start", "author"));
  const approved = advance(uploaded, "approve", "reviewer");
  assert.throws(() => advance(approved, "start", "reviewer"));
  assert.throws(() => advance(approved, "edit", "author", valid));
  const running = advance(approved, "start", "author");
  const paused = advance(running, "pause", "author");
  const ended = advance(advance(paused, "start", "author"), "end", "author");
  assert.equal(ended.version, 7);
  assert.equal(ended.status, "ended");
  assert.throws(() => advance(ended, "start", "author"));
});
test("credentials fail closed and query bounds are strict", () => {
  assert.throws(() => identity(undefined, {}));
  assert.throws(() => identity("Bearer bad", {}));
  assert.throws(() => page("0", "51"));
  assert.throws(() => page("1e3", "1"));
  assert.deepEqual(page(undefined, undefined), [0, 20]);
  assert.equal(version('"3"'), 3);
  assert.throws(() => version("3"));
});
