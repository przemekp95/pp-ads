import assert from "node:assert/strict";
const root = "http://127.0.0.1:4317";
assert.deepEqual(await fetch(`${root}/api/health`).then((r) => r.json()), {
  database: "Oracle",
  version: 1,
});
assert.match(await fetch(root).then((r) => r.text()), /PP Ads/);
assert.deepEqual(await fetch(root + "/api/stream/film").then((r) => r.json()), {
  id: "orbita",
  title: "Orbita",
});
