import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
assert.equal(process.env.PP_PROOF, "1");
assert.match(process.argv[2], /^\.local\/ness\.[A-Za-z0-9]+$/);
const origin = "http://127.0.0.1:4322";

const manifest = JSON.parse(
  readFileSync("apps/hub/src/test/resources/A-input.json", "utf8"),
);
const files = Object.fromEntries(
  manifest.data.bundle.files.map((id) => [
    id,
    Buffer.from(id).toString("base64"),
  ]),
);
assert.ok([undefined, "--100"].includes(process.argv[3]));
const trials = process.argv[3] === "--100" ? 100 : 1;
const publish = process.env.PP_TEMPO === "1";
const { now } = await import("../infra/tempo/timing.mjs");
const roots = [];
const completed = new Set();
for (let i = 0; i < trials; i++) {
  const trace = randomBytes(16).toString("hex");
  const spans = new Set();
  const issue = await fetch(`${origin}/api/v1/stream/break`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({ vp9: false }),
  });
  assert.equal(issue.status, 201);
  const root = randomBytes(8).toString("hex");
  const measured = new Map();
  const start = now();
  for (const [target, path, status, body] of [
    ["ads", "decisions", 201, await issue.json()],
    ["hub", "media/preview", 201, { provider: "A", manifest, files }],
  ]) {
    const response = await fetch(`${origin}/api/v1/${path}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: {
        origin,
        "Content-Type": "application/json",
        traceparent: `00-${trace}-${root}-01`,
        ...(target === "hub"
          ? { authorization: `Bearer ${process.env.MEDIA_ADMIN_TOKEN}` }
          : {}),
      },
      body: JSON.stringify(body),
    });

    assert.equal(response.status, status);
    const result = await response.json();
    if (target === "ads") assert.equal(result.fill, false);
    else assert.equal(result.title, "A_film");
    assert.equal(response.headers.get("x-request-id"), trace);
    const span = response.headers.get("traceparent")?.split("-")[2];
    let found = false;
    for (let retry = 0; retry < 30 && !found; retry++) {
      const events = ["stream", target].flatMap((service) =>
        readFileSync(`${process.argv[2]}/${service}.log`, "utf8")
          .split("\n")
          .filter((line) => line.startsWith("{") && line.includes(trace))
          .map((line) => JSON.parse(line)),
      );
      for (const event of events) {
        assert.equal(event.trace, trace);
        assert.match(event.span, /^[a-f0-9]{16}$/);
        assert.match(event.parent, /^[a-f0-9]{16}$/);
        assert.ok(
          Object.keys(event).every((k) =>
            ["service", "trace", "span", "parent", "kind", "status"].includes(
              k,
            ),
          ),
          "unexpected telemetry field",
        );
      }
      const incoming = events.find(
        (e) =>
          e.service === "stream" &&
          e.kind === "server" &&
          e.parent === root &&
          e.span === span &&
          e.status === status,
      );
      const child = events.find(
        (e) =>
          e.service === "stream" && e.kind === "client" && e.parent === span,
      );
      found = Boolean(
        incoming &&
        child &&
        events.some(
          (e) =>
            e.service === target &&
            e.kind === "server" &&
            e.parent === child.span &&
            e.status === (target === "hub" ? 200 : status),
        ),
      );
      if (!found) await delay(100);
      else
        for (const event of events) {
          spans.add(event.span);
          measured.set(event.span, event);
        }
    }
    assert.ok(found, `missing Stream → ${target} span chain`);
    if (trials === 1)
      console.log("Trace", trace, "Stream →", target, status, "verified");
  }
  assert.equal(spans.size, 6);
  if (publish && i === trials - 1) {
    const tempo = await import("../infra/tempo/export.mjs");
    await tempo.publish(process.argv[2], trace, root, start, now(), [
      ...measured.values(),
    ]);
  }
  if (process.env.PP_TRACE_DEMO === "1")
    roots.push({ trace, root, spans: [...spans] });
  completed.add(trace);
}
assert.equal(completed.size, trials);
if (roots.length)
  writeFileSync(process.argv[2] + "/roots.json", JSON.stringify(roots), {
    flag: "wx",
    mode: 0o600,
  });
console.log(
  `Verified ${completed.size}/${trials} trace IDs, ${trials * 2} branches, ${trials * 6} spans`,
);
