import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const ads = "http://127.0.0.1:4321",
  stream = "http://127.0.0.1:4322";
async function post(origin, path, body, token, version) {
  assert.match(token, /^[a-f0-9]{64}$/);
  const response = await fetch(origin + "/api/v1/" + path, {
    method: "POST",
    headers: {
      origin,
      authorization: "Bearer " + token,
      "content-type": Buffer.isBuffer(body) ? "video/webm" : "application/json",
      ...(version ? { "if-match": '"' + version + '"' } : {}),
    },
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  assert.equal(response.status, 201, path + " " + response.status);
  return response.json();
}
for (const provider of ["A", "B"]) {
  const fixture = (name) =>
    JSON.parse(
      readFileSync(
        "apps/hub/src/test/resources/" + provider + "-" + name + ".json",
        "utf8",
      ),
    );
  const manifest = fixture("input");
  const files = Object.fromEntries(
    manifest.data.bundle.files.map((id) => [
      id,
      Buffer.from(id).toString("base64"),
    ]),
  );
  assert.deepEqual(
    await post(
      stream,
      "media/preview",
      { provider, manifest, files },
      process.env.MEDIA_ADMIN_TOKEN,
    ),
    fixture("expected"),
  );
  console.log("Stream → Hub", provider, "ok");
}
const author = process.env.AUTHOR_TOKEN;
for (const placement of ["pre-roll", "mid-roll", "post-roll"]) {
  let h = await post(
    ads,
    "campaigns",
    {
      name: "Demo " + placement,
      category: "science",
      placement,
      publisher: "PP Stream",
      content: "orbita",
      start: "2025-01-01T00:00:00.000Z",
      end: "2099-01-01T00:00:00.000Z",
      priority: 100,
      cpm: 2000,
      budget: 20000000,
      daily: 20000000,
      pace: "fast",
      cap: 1,
      url: "https://pp.example/",
    },
    author,
  );
  for (const action of ["spot", "approve", "start"]) {
    h = await post(
      ads,
      "campaigns/" + h.id + "/" + action,
      action === "spot" ? readFileSync(".local/media/spot.webm") : {},
      action === "approve" ? process.env.REVIEWER_TOKEN : author,
      h.version,
    );
  }
  console.log(placement, "active");
}
