import assert from "node:assert/strict";
import test from "node:test";
import { createHttp } from "../apps/api/main.js";
import { vastXml } from "../packages/contracts/vast.js";

const token = "11111111-1111-4111-8111-111111111111";
const origin = "http://127.0.0.1:4318";
const selected = {
  fill: true,
  campaign: "22222222-2222-4222-8222-222222222222",
  spot: "33333333-3333-4333-8333-333333333333",
  version: 4,
} as const;

test("v1 Inline identifies the selected campaign and creative and uses the signed media and confirmation routes", () => {
  const xml = vastXml(origin, token, selected);
  for (const field of [
    `<Ad id="${selected.campaign}">`,
    `<Creative id="${selected.spot}">`,
    `<AdServingId>${token}</AdServingId>`,
    `<Impression>${origin}/api/v1/decisions/confirm</Impression>`,
    `>${origin}/api/v1/decisions/media</MediaFile>`,
  ])
    assert.ok(xml.includes(field), field);
  assert.throws(() =>
    vastXml(origin, token, { ...selected, spot: '"/><Wrapper/>' }),
  );
});

test("v1 serves the Orbita schedule", async (t) => {
  const app = await createHttp("demo");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const url = await app.getUrl();
  const response = await fetch(url + "/api/v1/stream/vmap");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/xml/);
  assert.deepEqual(
    [...(await response.text()).matchAll(/timeOffset="([^"]+)"/g)].map(
      (m) => m[1],
    ),
    ["start", "00:00:45", "end"],
  );
});

test("v1 refuses unauthenticated VAST requests", async (t) => {
  const app = await createHttp("ads");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const url = await app.getUrl();
  const denied = await fetch(url + "/api/v1/decisions/vast", {
    method: "POST",
    headers: { origin: url, "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(denied.status, 403);
});
