import assert from "node:assert/strict";
import { mock } from "node:test";
import db from "oracledb";
import { connect } from "../dist/apps/api/ads/index.js";
import { createHttp } from "../dist/apps/api/main.js";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
await connect(true);
assert.equal(db.getPool().connectionsOpen, 6);
const app = await createHttp("ads");
await app.listen(0, "127.0.0.1");
const origin = await app.getUrl();
const stream = "http://127.0.0.1:4322";
const queries = [],
  waits = [];
const acquire = db.getConnection.bind(db);
const exec = db.Connection.prototype.execute;
mock.method(db, "getConnection", async (...args) => {
  const start = performance.now();
  const c = await acquire(...args);
  waits.push(performance.now() - start);
  return c;
});
mock.method(db.Connection.prototype, "execute", async function (...args) {
  const start = performance.now();
  try {
    return await exec.apply(this, args);
  } finally {
    queries.push(performance.now() - start);
  }
});
async function post(base, path, data, encoding = "identity") {
  const start = performance.now();
  const response = await fetch(base + "/api/v1/" + path, {
    method: "POST",
    headers: {
      origin: base,
      "content-type": "application/json",
      "accept-encoding": encoding === "load" ? "identity" : encoding,
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 201);
  const bytes = await response.arrayBuffer();
  const ms = performance.now() - start;
  if (path === "decisions/report") {
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-encoding"), null);
    assert.equal(
      Number(response.headers.get("content-length")),
      bytes.byteLength,
    );
    if (encoding !== "load")
      console.log(
        encoding,
        bytes.byteLength,
        "bytes",
        ms.toFixed(2),
        "ms",
        queries.length,
        "SQL",
        queries.reduce((a, b) => a + b, 0).toFixed(2),
        "ms",
      );
  }
  return JSON.parse(Buffer.from(bytes).toString());
}
try {
  let signed;
  for (let i = 1; i <= 21; i++) {
    signed = await post(stream, "stream/break", { vp9: true });
    queries.length = 0;
    const choice = await post(origin, "decisions", signed);
    assert.equal(choice.fill, true);
    assert.equal(queries.length, 7);
    if (i === 1 || i === 21)
      console.log(
        "decision",
        i,
        queries.length,
        "SQL",
        queries.reduce((a, b) => a + b, 0).toFixed(2),
        "ms",
      );
    assert.equal(
      (await post(origin, "decisions/release", signed)).state,
      "released",
    );
    if (i === 1 || i === 21) {
      for (const encoding of ["identity", "gzip"]) {
        queries.length = 0;
        const receipt = await post(
          origin,
          "decisions/report",
          signed,
          encoding,
        );
        assert.equal(receipt.reconciled, true);
        assert.equal(receipt.count, 4);
        assert.equal(queries.length, 2);
        queries.length = 0;
        const start = performance.now();
        const audit = await fetch(
          origin + "/api/v1/campaigns/" + choice.campaign + "/audit",
          {
            headers: {
              authorization: "Bearer " + process.env.REVIEWER_TOKEN,
              "accept-encoding": encoding,
            },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          },
        );
        assert.equal(audit.status, 200);
        const bytes = await audit.arrayBuffer();
        assert.equal(
          JSON.parse(Buffer.from(bytes).toString()).campaign,
          choice.campaign,
        );
        assert.equal(audit.headers.get("cache-control"), "no-store");
        assert.equal(audit.headers.get("content-encoding"), null);
        assert.equal(
          Number(audit.headers.get("content-length")),
          bytes.byteLength,
        );
        assert.equal(queries.length, 2);
        console.log(
          "audit",
          encoding,
          bytes.byteLength,
          "bytes",
          (performance.now() - start).toFixed(2),
          "ms",
          queries.length,
          "SQL",
          queries.reduce((a, b) => a + b, 0).toFixed(2),
          "ms",
        );
      }
    }
  }
  waits.length = queries.length = 0;
  await Promise.all(
    Array.from({ length: 16 }, () =>
      post(origin, "decisions/report", signed, "load"),
    ),
  );
  assert.equal(queries.length, 32);
  console.log(
    "pool",
    db.getPool().poolMax,
    "requests",
    waits.length,
    "max acquisition",
    Math.max(...waits).toFixed(2),
    "ms",
  );
} finally {
  mock.restoreAll();
  await app.close();
  await db.getPool().close(1);
}
