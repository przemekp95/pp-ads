import { probe } from "../apps/api/media/probe.ts";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

assert.equal(process.permission.has("child"), false);
assert.deepEqual(await probe(await readFile(".local/media/spot.webm")), {
  ok: false,
  reason: "PROBE_UNAVAILABLE",
});
