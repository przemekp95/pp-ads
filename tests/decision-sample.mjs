import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const trace = randomBytes(16).toString("hex");
const root = randomBytes(8).toString("hex");
const dir = process.argv[3];
assert.match(dir, /^\.local\/ness\.[a-zA-Z0-9]+$/);
const phase = process.argv[2];
assert.ok(["down", "up"].includes(phase));
const origin = "http://127.0.0.1:4322";
const post = (path, input) =>
  fetch(origin + "/api/v1/" + path, {
    method: "POST",
    headers: {
      origin,
      ...(path === "decisions"
        ? { traceparent: "00-" + trace + "-" + root + "-01" }
        : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
const issue = await post("stream/break", { vp9: false });
assert.equal(issue.status, 201);
const response = await post("decisions", await issue.json());
assert.equal(response.status, phase === "up" ? 201 : 503);
if (phase === "up") assert.equal((await response.json()).fill, false);
assert.equal(response.headers.get("x-request-id"), trace);
function proof() {
  const rows = readFileSync(dir + "/stream.log", "utf8")
    .split("\n")
    .filter((l) => l.startsWith("{") && l.includes(trace))
    .map((l) => JSON.parse(l));
  const server = rows.find(
    (r) =>
      r.service === "stream" &&
      r.kind === "server" &&
      r.status === response.status &&
      r.parent === root,
  );
  return (
    server && rows.some((r) => r.kind === "client" && r.parent === server.span)
  );
}
for (let n = 0; n < 20 && !proof(); n++) await delay(50);
assert.ok(proof());
console.log("Decision via Stream", phase, response.status, "trace", trace);
