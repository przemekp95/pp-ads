import { get } from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { serviceProfile, createHttp } from "../apps/api/main.js";

test("combined by default, invalid service fails closed", () => {
  assert.equal(serviceProfile(undefined), "demo");
  assert.throws(() => serviceProfile("typo"));
});

for (const mode of ["ads", "stream", "demo"] as const) {
  test(`${mode} exposes only its own routes`, async (t) => {
    const app = await createHttp(mode);
    t.after(() => app.close());
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();
    const request = fetch;
    const calls: string[] = [];
    if (mode === "stream") {
      t.mock.method(
        globalThis,
        "fetch",
        async (address: string, init: RequestInit) => {
          calls.push(address);
          const headers = new Headers(init.headers);
          if (
            headers.has("authorization") ||
            headers.get("origin") !== "http://127.0.0.1:4321" ||
            init.redirect !== "error"
          )
            return new Response(null, { status: 400 });
          if (address.endsWith("/media")) throw Error("offline");
          return Response.json({ fill: false }, { status: 201 });
        },
      );
    }
    const post = async (path: string, origin = url) =>
      (
        await request(`${url}/api/v1/${path}`, {
          method: "POST",
          headers: {
            authorization: "Bearer synthetic",
            origin,
            "content-type": "application/json",
          },
          body: "{}",
        })
      ).status;
    assert.equal(await post("decisions"), mode === "stream" ? 201 : 403);
    assert.equal(await post("stream/break"), mode === "ads" ? 404 : 400);
    assert.equal(await post("stream/break", "https://example.org"), 403);
    if (mode === "stream") {
      assert.equal(await post("decisions/media"), 503);
      assert.equal(await post("decisions", "https://example.org"), 403);
      assert.equal((await request(`${url}/api/report`)).status, 404);
      assert.deepEqual(calls, [
        "http://127.0.0.1:4321/api/v1/decisions",
        "http://127.0.0.1:4321/api/v1/decisions/media",
      ]);
    }
    if (mode === "ads") assert.equal((await request(`${url}/`)).status, 404);
  });
}
test("only explicit local split pods bind beyond loopback", async () => {
  const { listenHost } = await import("../apps/api/main.js");
  const pod = { PP_PROFILE: "local", PP_BIND_POD: "1" };
  assert.equal(listenHost("ads", pod), "0.0.0.0");
  assert.equal(listenHost("stream", pod), "0.0.0.0");
  assert.equal(listenHost("demo", pod), "127.0.0.1");
  assert.equal(listenHost("ads", { PP_BIND_POD: "1" }), "127.0.0.1");
  assert.equal(listenHost("stream", {}), "127.0.0.1");
});
test("ads accepts service DNS only in local pod", async (t) => {
  for (const pod of [false, true]) {
    const app = await createHttp(
      "ads",
      pod ? { PP_PROFILE: "local", PP_BIND_POD: "1" } : {},
    );
    t.after(() => app.close());
    await app.listen(0, "127.0.0.1");
    const url = new URL(await app.getUrl());
    for (const host of ["pp-ads", "foreign"]) {
      const code = await new Promise((resolve, reject) =>
        get(url, { headers: { Host: `${host}:${url.port}` } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on("error", reject),
      );
      assert.equal(code, pod && host === "pp-ads" ? 404 : 403);
    }
  }
});
test("stream rejects oversized chunked ad responses", async (t) => {
  const app = await createHttp("stream");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const request = fetch;
  t.mock.method(globalThis, "fetch", async (address: string) => {
    const media = address.endsWith("/media");
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(media ? 10 * 1024 * 1024 : 65536));
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
      }),
      {
        headers: { "content-type": media ? "video/webm" : "application/json" },
      },
    );
  });
  for (const path of ["", "/media"]) {
    const result = await request(`${origin}/api/v1/decisions${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{}",
    });
    await result.body?.cancel();
    assert.equal(result.status, 503);
  }
});
test("Stream signs three positions and forwards ledger requests only to Ads", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    PP_PROFILE: "local",
    ISSUER_KEY: "a".repeat(64),
  });
  const app = await createHttp("stream");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl(),
    request = fetch;
  const post = (path: string, data: unknown) =>
    request(origin + "/api/v1/" + path, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (address: string) => {
    calls.push(address);
    return Response.json({ state: "spent" }, { status: 201 });
  });
  for (const placement of ["mid-roll", "post-roll", "pre-roll"]) {
    const result = await post("stream/break", { vp9: true, placement });
    assert.equal(result.status, 201);
    assert.equal((await result.json()).context.placement, placement);
  }
  assert.equal(
    (await post("stream/break", { vp9: true, placement: "x" })).status,
    400,
  );
  for (const op of ["confirm", "release", "report"]) {
    assert.equal((await post("decisions/" + op, {})).status, 201);
    assert.equal(calls.at(-1), "http://127.0.0.1:4321/api/v1/decisions/" + op);
  }
  assert.equal((await post("stream/hls", { custom: "forbidden" })).status, 400);
  assert.equal((await post("media/preview", {})).status, 401);
});

test("lab diagnostics are local proof only and expose a token-free VAST summary", async (t) => {
  for (const proof of ["0", "1"]) {
    const app = await createHttp("ads", {
      PP_PROFILE: "local",
      PP_PROOF: proof,
    });
    t.after(() => app.close());
    await app.listen(0, "127.0.0.1");
    const r = await fetch((await app.getUrl()) + "/api/lab/vast");
    assert.equal(r.status, proof === "1" ? 200 : 404);
    if (r.ok) {
      const { xml, ...info } = await r.json();
      assert.deepEqual(info, { duration: "00:00:10", creatives: 1 });
      assert.match(
        xml,
        /^<VAST version="4.3">[\s\S]*<MediaFile [^>]+>\[redacted\]<\/MediaFile>[\s\S]*<\/VAST>$/,
      );
      assert.doesNotMatch(xml, /https?:|127\.0|impression\/|\?/i);
    }
  }
});
test("local lab recognizes only Hub metrics and never reflects the response", async (t) => {
  const { inspectLab } = await import("../apps/api/stream/lab.js");
  let hub = "private";
  t.mock.method(
    globalThis,
    "fetch",
    async (address: string) =>
      new Response(address.endsWith("/metrics") ? hub : "{}"),
  );
  assert.equal((await inspectLab()).hub, false);
  hub = 'pp_http_requests_total{service="hub",status="2xx"} 4\nprivate';
  const snapshot = await inspectLab();
  assert.equal(snapshot.hub, true);
  assert.ok(!JSON.stringify(snapshot).includes("private"));
});
