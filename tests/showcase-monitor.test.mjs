import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { sample } from "../scripts/showcase-monitor.mjs";

const services = { 4321: "ads", 4322: "stream", 18093: "hub", 18921: "tv" };
function body(service) {
  if (service === "tv")
    return JSON.stringify({
      now: "Orbita I",
      next: "Orbita II",
      edge: 9,
      token: "PRIVATE",
    });
  return [
    "PRIVATE",
    "pp_outbox_snapshot_ok 1",
    ...["http", "decision"].flatMap((kind) =>
      [1, 2, 3, 4, 5].map(
        (i) =>
          `pp_${kind}_requests_total{service="${service}",status="${i}xx"} ${i}`,
      ),
    ),
  ].join("\n");
}
function response(text, statusCode = 200) {
  return Object.assign(Readable.from([Buffer.from(text)]), { statusCode });
}
test("fixed loopback GETs without proxy, viewer, raw bodies or arbitrary labels", async () => {
  const requests = [];
  const result = await sample((options, reply) => {
    requests.push(options);
    reply(response(body(services[options.port])));
    return new EventEmitter();
  });
  assert.equal(result.ok, true);
  assert.equal(requests.length, 4);
  for (const o of requests) {
    assert.equal(o.hostname, "127.0.0.1");
    assert.equal(o.agent, false);
    assert.equal(o.path, o.port === 18921 ? "/guide" : "/metrics");
    assert.equal(o.headers, undefined);
    assert.ok(o.signal instanceof AbortSignal);
  }
  assert.equal(result.ads.decision2xx, 2);
  assert.equal(result.stream.decision5xx, 5);
  assert.equal(result.hub.http5xx, 5);
  assert.equal(result.hub.decision5xx, undefined);
  assert.equal(result.tv.edge, 9);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|Orbita/);
});
test("reject malformed counters, redirects, failures and oversized payloads independently", async () => {
  let calls = 0;
  const result = await sample(({ port }, reply) => {
    calls++;
    const req = new EventEmitter();
    if (port === 4321) reply(response(body("stream")));
    if (port === 4322) reply(response(body("stream"), 302));
    if (port === 18093)
      queueMicrotask(() => req.emit("error", Error("PRIVATE")));
    if (port === 18921) reply(response(body("tv") + " ".repeat(65536)));
    return req;
  });
  assert.equal(calls, 4);
  assert.equal(result.ok, false);
  for (const service of Object.values(services))
    assert.equal(result[service].up, false);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});
test("outbox failure, duplicate series and invalid edge cannot masquerade as success", async () => {
  const result = await sample(({ port }, reply) => {
    const text = body(services[port]);
    reply(
      response(
        port === 4321
          ? text.replace("snapshot_ok 1", "snapshot_ok 0")
          : port === 4322
            ? `${text}\n${text}`
            : port === 18921
              ? '{"edge":-1}'
              : text,
      ),
    );
    return new EventEmitter();
  });
  assert.equal(result.ok, false);
  assert.equal(result.ads.snapshotOk, false);
  assert.equal(result.hub.up, true);
  assert.equal(result.stream.up, false);
  assert.equal(result.tv.up, false);
});
