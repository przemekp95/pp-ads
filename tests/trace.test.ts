import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { telemetry, traceHeaders } from "../packages/contracts/telemetry.js";

async function serve(pod: boolean, upstream?: string) {
  const middleware = telemetry(upstream ? "stream" : "ads", pod);
  const server = createServer((req, res) =>
    middleware(req, res, async () => {
      if (req.url === "/metrics") {
        res.writeHead(404).end();
        return;
      }
      if (!upstream) {
        res.writeHead(400).end();
        return;
      }
      const children = await Promise.all(
        [1, 2].map(async () => {
          const headers = traceHeaders();
          const response = await fetch(upstream, { headers });
          return [headers.traceparent, response.headers.get("traceparent")];
        }),
      );
      res.end(JSON.stringify(children));
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => server.close(),
  };
}
test("trace correlation isolates requests and counters remain private", async (t) => {
  const ads = await serve(false);
  t.after(ads.close);
  const stream = await serve(true, ads.url);
  t.after(stream.close);
  await Promise.all(
    ["a", "b"].map(async (digit) => {
      const id = digit.repeat(32);
      const response = await fetch(stream.url, {
        headers: { traceparent: `00-${id}-1234567890abcdef-01` },
      });
      assert.equal(response.headers.get("x-request-id"), id);
      const hops = [
        response.headers.get("traceparent"),
        ...(await response.json()).flat(),
      ];
      assert.equal(new Set(hops).size, 5);
      for (const hop of hops)
        assert.match(hop, new RegExp(`^00-${id}-[a-f0-9]{16}-01$`));
    }),
  );
  const metrics = await (await fetch(ads.url + "/metrics")).text();
  assert.match(
    metrics,
    /pp_http_requests_total\{service="ads",status="4xx"\} 4\n/,
  );
  assert.ok(!metrics.includes("a".repeat(32)));
  assert.equal((await fetch(stream.url + "/metrics")).status, 404);
  const invalid = await fetch(ads.url, {
    headers: { traceparent: `00-${"0".repeat(32)}-1234567890abcdef-01` },
  });
  assert.match(
    invalid.headers.get("traceparent") ?? "",
    /^00-(?!0{32})[a-f0-9]{32}-[a-f0-9]{16}-00$/,
  );
});

test("Stream clients pass the active trace to both Ads and Hub", async (t) => {
  const { callAds } = await import("../apps/api/stream/ads-client.js");
  const { receiveViaHub } = await import("../apps/api/media/hub.js");
  const { readFileSync } = await import("node:fs");
  const manifest = readFileSync(
    "apps/hub/src/test/resources/A-input.json",
    "utf8",
  );
  const files = new Map<string, Buffer>(
    JSON.parse(manifest).data.bundle.files.map((id: string) => [
      id,
      Buffer.from(id),
    ]),
  );
  const traces: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      traces.push(new Headers(options.headers).get("traceparent") ?? "");
      return url.includes("/preview/")
        ? Response.json(
            JSON.parse(
              readFileSync(
                "apps/hub/src/test/resources/A-expected.json",
                "utf8",
              ),
            ),
          )
        : Response.json({});
    },
  );
  const { IncomingMessage, ServerResponse } = await import("node:http");
  const { Socket } = await import("node:net");
  const req = new IncomingMessage(new Socket());
  const trace = "c".repeat(32);
  req.headers.traceparent = `00-${trace}-1234567890abcdef-00`;
  const res = new ServerResponse(req);
  await new Promise<void>((resolve, reject) => {
    telemetry("stream", false)(req, res, () => {
      Promise.all([
        callAds("", {}),
        receiveViaHub("A", "pp", manifest, files),
      ]).then(() => resolve(), reject);
    });
  });
  assert.equal(new Set(traces).size, 2);
  for (const value of traces)
    assert.match(value, new RegExp(`^00-${trace}-[a-f0-9]{16}-00$`));
});

test("proof logs link spans without URL or credentials", async (t) => {
  const before = process.env.PP_PROOF;
  process.env.PP_PROOF = "1";
  t.after(() => {
    if (before === undefined) delete process.env.PP_PROOF;
    else process.env.PP_PROOF = before;
  });
  const ads = await serve(false);
  const stream = await serve(true, ads.url);
  t.after(ads.close);
  t.after(stream.close);
  const lines: string[] = [];
  t.mock.method(console, "info", (line: string) => lines.push(line));
  await fetch(stream.url + "/private", {
    headers: {
      traceparent: `00-${"d".repeat(32)}-1234567890abcdef-01`,
      authorization: "secret",
    },
  });
  assert.equal(lines.length, 5);
  assert.doesNotMatch(lines.join(""), /secret|private/);
  const events = lines.map((line) => JSON.parse(line));
  const clients = events.filter((e) => e.kind === "client");
  assert.equal(clients.length, 2);
  for (const child of clients)
    assert.ok(
      events.some((e) => e.service === "ads" && e.parent === child.span),
    );
});
