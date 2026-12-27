import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
const url = `http://127.0.0.1:${process.env.PP_SERVICE === "stream" ? 4322 : 4318}/api/v1/hooks/A`;
for (const [headers, body, expected] of [
  [{ "content-type": "text/plain" }, "{}", 415],
  [
    { "content-type": "application/json", "content-encoding": "gzip" },
    gzipSync("{}"),
    415,
  ],
  [
    { "content-type": "application/json" },
    JSON.stringify("z".repeat(4096)),
    413,
  ],
  [
    { "content-type": "application/json", origin: "http://example.invalid" },
    "{}",
    403,
  ],
]) {
  const r = await fetch(url, { headers, method: "POST", body });
  assert.equal(r.status, expected);
}
console.log("Hook transport policies OK");
