import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const body = await readFile(".local/media/spot.webm");
const origin = "http://127.0.0.1:4318";
const send = () =>
  fetch(origin + "/api/v1/media/ingest", {
    method: "POST",
    headers: {
      origin,
      authorization: "Bearer " + process.env.MEDIA_ADMIN_TOKEN,
      "content-type": "video/webm",
      "x-content-sha256": createHash("sha256").update(body).digest("hex"),
    },
    body,
  });
const first = await send();
assert.equal(first.status, 201);
const retry = await send();
assert.equal(retry.status, 201);
assert.deepEqual(await first.json(), await retry.json());
console.log("Replay preserved receipt");
