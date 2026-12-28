import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const dir = process.argv[2];
assert.match(dir, /^\.local\/ness\.[a-zA-Z0-9]+$/);
const read = (name) => readFileSync(dir + "/" + name, "utf8");
const stopped = read("collector.stopped");
assert.match(stopped, /^[1-9][0-9]*$/);
assert.equal(stopped, read("collector.ready"));
assert.throws(() => process.kill(Number(stopped), 0), { code: "ESRCH" });
const fingerprint = () => {
  const spans = read("spans.jsonl");
  assert.ok(spans.length > 0);
  return createHash("sha256").update(spans).digest("hex");
};
const before = fingerprint();
const trace = randomBytes(16).toString("hex");
const response = await fetch("http://127.0.0.1:4321/api/health", {
  headers: {
    traceparent: "00-" + trace + "-" + randomBytes(8).toString("hex") + "-01",
  },
  redirect: "error",
  signal: AbortSignal.timeout(3000),
});
assert.equal(response.status, 200);
assert.equal(response.headers.get("x-request-id"), trace);
await response.body?.cancel();

// --offline selects the existing zero-fill assertions. Ads remains healthy.
const film = spawnSync(process.execPath, ["tests/ness-hls.mjs", "--offline"], {
  encoding: "utf8",
  timeout: 75000,
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  },
});
if (film.error) throw film.error;
assert.equal(film.status, 0, "Chromium no-fill playback failed");
assert.match(film.stdout, /^Presented frames in 6 two-second intervals$/m);
assert.match(film.stdout, /^HLS 6 segments 0 confirmed 0 attempts$/m);
assert.ok(
  read("ads.log")
    .split("\n")
    .some(
      (line) =>
        line.startsWith("{") &&
        line.includes(trace) &&
        JSON.parse(line).trace === trace,
    ),
  "health span missing at source",
);
assert.equal(fingerprint(), before);
console.log(
  "Collector stopped, sampled Ads health emitted locally, spans unchanged",
);
console.log(film.stdout.trim());
