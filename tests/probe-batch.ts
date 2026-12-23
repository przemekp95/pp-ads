import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { probe } from "../apps/api/media/probe.js";

const spot = await readFile(".local/media/spot.webm");
const film = await readFile(".local/media/film.webm");

test("100 distinct synthetic packages: 80 valid, 20 truncated or broken", async () => {
  const hashes = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const data = Buffer.from(i % 2 ? film : spot);
    const marker = data.indexOf("Synthetic");
    assert.ok(marker > 0);
    data.write(String(i).padStart(2, "0"), marker);
    if (i >= 90) data.fill(0, 48, 1024 + i);
    const input = i >= 80 && i < 90 ? data.subarray(0, data.length - i) : data;
    hashes.add(createHash("sha256").update(input).digest("hex"));
    assert.deepEqual(
      await probe(input),
      i < 80
        ? { ok: true, reason: "OK", durationMs: i % 2 ? 90000 : 10000 }
        : { ok: false, reason: "INVALID_MEDIA" },
      `package ${i}`,
    );
  }
  assert.equal(hashes.size, 100);
});

test("rejects excess concurrent work without accepting unexamined bytes", async () => {
  const results = await Promise.all([probe(spot), probe(film), probe(spot)]);
  assert.deepEqual(
    results.map((r) => r.reason),
    ["OK", "OK", "PROBE_UNAVAILABLE"],
  );
});
