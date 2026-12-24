import assert from "node:assert/strict";
import test from "node:test";
import { publish } from "./adapter.mjs";

const asset = new Blob(["fixture"], { type: "video/webm" });
const record = { friendly_token: "abc-123", title: "PP Stream Orbita" };
test("POST synthetic video then reconcile persisted metadata", async () => {
  const calls = [];
  const result = await publish(asset, "fixture", async (url, init) => {
    calls.push(url);
    assert.equal(init.redirect, "error");
    assert.match(init.headers.Authorization, /^Basic /);
    if (calls.length === 1) {
      assert.equal(init.method, "POST");
      assert.equal(await init.body.get("media_file").text(), "fixture");
      assert.equal(init.body.get("title"), record.title);
      return Response.json(record, { status: 201 });
    }
    return Response.json(record);
  });
  assert.deepEqual(calls, [
    "http://10.231.115.5/api/v1/media",
    "http://10.231.115.5/api/v1/media/abc-123",
  ]);
  assert.equal(result, record.friendly_token);
});
test("lost acknowledgement never resubmits an upload", async () => {
  let count = 0;
  await assert.rejects(
    publish(asset, "fixture", async () => {
      count++;
      throw Error("lost");
    }),
    /lost/,
  );
  assert.equal(count, 1);
});
test("reject invalid identity, denied access or inconsistent detail", async () => {
  for (const responses of [
    [new Response(null, { status: 403 })],
    [Response.json({ ...record, friendly_token: "../x" }, { status: 201 })],
    [
      Response.json(record, { status: 201 }),
      Response.json({ ...record, title: "other" }),
    ],
  ]) {
    await assert.rejects(
      publish(asset, "fixture", async () => responses.shift()),
      /MediaCMS/,
    );
  }
});
test("MediaCMS detail identifies the upload through its local view URL", async () => {
  for (const [url, valid] of [
    ["http://10.231.115.5/view?m=abc-123", true],
    ["http://10.231.115.5/view?m=wrong", false],
    ["https://example.invalid/view?m=abc-123", false],
    ["http://10.231.115.5/view?m=abc-123&m=wrong", false],
  ]) {
    const responses = [
      Response.json(record, { status: 201 }),
      Response.json({ title: record.title, url }),
    ];
    const result = publish(asset, "fixture", async () => responses.shift());
    if (valid) assert.equal(await result, record.friendly_token);
    else await assert.rejects(result, /read-back mismatch/);
  }
});
