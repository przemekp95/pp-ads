import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const origin =
  process.env.PP_PROOF === "1"
    ? "http://127.0.0.1:4318"
    : "http://127.0.0.1:4317";
const root = origin + "/api/v1/campaigns";
const author = process.env.AUTHOR_TOKEN,
  reviewer = process.env.REVIEWER_TOKEN;
assert.ok(author && reviewer);
async function request(path, token, body, tag) {
  const response = await fetch(root + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin,
      Authorization: "Bearer " + token,
      ...(tag ? { "If-Match": '"' + tag + '"' } : {}),
      "Content-Type": Buffer.isBuffer(body) ? "video/webm" : "application/json",
    },
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  assert.ok(response.headers.get("x-request-id"));
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response;
}
const fields = {
  name: "Test HTTP",
  publisher: "PP Stream",
  placement: "pre-roll",
  category: "science",
  content: "orbita",
  start: "2025-01-01T00:00:00.000Z",
  end: "2099-01-01T00:00:00.000Z",
  priority: 1,
  cpm: 2000,
  budget: 40000,
  daily: 40000,
  pace: "even",
  cap: 1,
  url: "https://pp.example/",
};
assert.equal((await request("", "invalid")).status, 401);
assert.equal((await request("?limit=51", author)).status, 400);
assert.equal((await request("", reviewer, fields)).status, 403);
const draft = await request("", author, fields);
assert.equal(draft.status, 201);
const path = "/" + (await draft.json()).id;
const results = await Promise.all(
  [2, 3].map((priority) =>
    request(path + "/edit", author, { ...fields, priority }, 1),
  ),
);
assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
const winner = await results.find((r) => r.ok).json();
assert.deepEqual(await (await request(path, author)).json(), winner);
assert.equal(
  (await request(path + "/spot", author, Buffer.from("invalid"), 2)).status,
  400,
);
const video = readFileSync(".local/media/spot.webm");
assert.equal((await request(path + "/spot", author, video, 2)).status, 201);
assert.deepEqual(
  Buffer.from(await (await request(path + "/spot", reviewer)).arrayBuffer()),
  video,
);
for (const [action, token, v, status] of [
  ["approve", author, 3, 403],
  ["approve", reviewer, 3, 201],
  ["start", reviewer, 4, 403],
  ["start", author, 4, 201],
  ["pause", author, 5, 201],
  ["end", author, 6, 201],
  ["start", author, 7, 409],
]) {
  assert.equal(
    (await request(path + "/" + action, token, {}, v)).status,
    status,
    action,
  );
}
const history = await (await request(path + "/history", reviewer)).json();
assert.deepEqual(
  history.map((x) => x.version),
  [7, 6, 5, 4, 3, 2, 1],
);
assert.equal(history[3].actor, "reviewer");
console.log("Role, version race, spot, transitions, audit OK");
assert.equal(
  (await request("/00000000-0000-4000-8000-000000000001/history", author))
    .status,
  404,
);
