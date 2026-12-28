import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import test from "node:test";
import { telemetry } from "../packages/contracts/telemetry.js";

function probe(service: "stream" | "ads" | "demo", pod = false) {
  const middleware = telemetry(service, pod);
  return (url: string, status = 200, method = "POST") => {
    const socket = new Socket();
    Object.defineProperties(socket, {
      localAddress: { value: "127.0.0.1" },
      remoteAddress: { value: "127.0.0.1" },
      localPort: { value: 4322 },
    });
    const req = new IncomingMessage(socket);
    req.url = url;
    req.method = method;
    req.headers.host = "127.0.0.1:4322";
    req.headers.authorization = "private";
    const res = new ServerResponse(req);
    let body = "";
    res.write = (value) => {
      body += value;
      return true;
    };
    middleware(req, res, () => {
      res.statusCode = status;
      res.emit("finish");
    });
    return { body, status: res.statusCode };
  };
}
for (const service of ["ads", "stream"] as const) {
  test(
    service + " exports decision-only latency and bounded status counts",
    (t) => {
      const request = probe(service);
      let now = 0;
      t.mock.method(performance, "now", () => (now += 150));
      const path = "/api/v1/decisions";
      request(path + "?token=private", 201);
      request(path + "/", 400);
      request(path, 503);
      request(path + "/confirm", 503);
      request(path + "-private", 401);
      request(path, 200, "GET");
      const { body } = request("/metrics", 200, "GET");
      assert.doesNotMatch(body, /private|token|decisions\//);
      assert.ok(
        body.includes(
          `pp_http_requests_total{service="${service}",status="5xx"} 2\n`,
        ),
      );
      for (const status of ["2xx", "4xx", "5xx"]) {
        assert.ok(
          body.includes(
            `pp_decision_requests_total{service="${service}",status="${status}"} 1\n`,
          ),
        );
      }
      const metric = `pp_decision_seconds_bucket{service="${service}",le="`;
      for (const [le, n] of [
        ["0.1", 0],
        ["0.15", 3],
        ["+Inf", 3],
      ]) {
        assert.ok(body.includes(metric + le + '"} ' + n + "\n"));
      }
      assert.ok(
        body.includes(`pp_decision_seconds_sum{service="${service}"} 0.45\n`),
      );
      assert.ok(
        body.includes(`pp_decision_seconds_count{service="${service}"} 3\n`),
      );
    },
  );
}
test("private metrics are absent on pod and demo paths", () => {
  assert.equal(probe("stream", true)("/metrics", 200, "GET").status, 404);
  assert.doesNotMatch(
    probe("demo")("/metrics", 200, "GET").body,
    /pp_decision/,
  );
});
