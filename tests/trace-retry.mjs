import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { verifyRetry } from "./trace-proof.mjs";
const dir = process.argv[2];
assert.match(dir, /^\.local\/ness\.[A-Za-z0-9]+$/);
const cases = JSON.parse(readFileSync(dir + "/roots.json", "utf8"));
assert.equal(cases.length, 100);
const expected = new Map(cases.map((c) => [c.trace, c]));
assert.equal(expected.size, 100);
const origin = "http://127.0.0.1:4322";
// Hold only the first reply. Stream completes the request before the Hub client times out.
const proxy = createServer(async (req, res) => {
  const header = req.headers.traceparent;
  const trial = expected.get(header?.split("-")[1]);
  if (
    !trial ||
    req.method !== "POST" ||
    req.url !== "/api/v1/stream/break" ||
    req.headers.origin !== origin ||
    req.headers.host !== "127.0.0.1:14322"
  )
    return res.writeHead(403).end();
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 100) throw Error("unexpected body");
    }
    assert.deepEqual(JSON.parse(body), { vp9: false });
    const attempt = (trial.attempts ?? 0) + 1;
    trial.attempts = attempt;
    const r = await fetch(origin + req.url, {
      method: "POST",
      body,
      headers: {
        origin,
        traceparent: header,
        "content-type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    await r.arrayBuffer();
    if (attempt === 1) await delay(1400);
    if (!res.destroyed) res.writeHead(r.status).end();
  } catch {
    res.writeHead(502).end();
  }
});
await new Promise((resolve, reject) =>
  proxy.once("error", reject).listen(14322, "127.0.0.1", resolve),
);
try {
  for (let i = 0; i < 100; i += 5) {
    await Promise.all(
      cases.slice(i, i + 5).map(async (c) => {
        const r = await fetch("http://127.0.0.1:18093/v1/proof/stream", {
          method: "POST",
          headers: { traceparent: "00-" + c.trace + "-" + c.root + "-01" },
          redirect: "error",
          signal: AbortSignal.timeout(6000),
        });
        assert.equal(r.status, 204);
        c.request = r.headers.get("traceparent")?.split("-")[2];
        assert.ok(c.request);
        assert.equal(c.attempts, 2);
      }),
    );
  }
} finally {
  proxy.close();
  proxy.closeAllConnections();
}
for (let n = 0; n < 40; n++) {
  if (
    readFileSync(dir + "/spans.jsonl", "utf8")
      .trim()
      .split("\n").length >= 1100
  )
    break;
  await delay(50);
}
const grouped = Map.groupBy(
  readFileSync(dir + "/spans.jsonl", "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line)),
  (r) => r.trace,
);
for (const c of cases) {
  const rows = grouped.get(c.trace);
  assert.equal(rows?.length, 11);
  assert.equal(new Set(rows.map((r) => r.span)).size, 11);
  const forward = rows.filter((r) => c.spans.includes(r.span));
  assert.equal(forward.length, 6);
  verifyRetry(
    rows.filter((r) => !c.spans.includes(r.span)),
    c.root,
    c.request,
  );
}
console.log(
  "100 correlated traces, 1100 unique spans within traces, 100 first-response timeouts and 100 successful retries",
);
