import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decision,
  campaign,
  film,
  impressionUrl,
} from "../packages/contracts/index.js";
test("Ads studio accepts integral settings and rejects malformed campaign payloads", () => {
  const c = { budget: 40000, cpm: 2000, cap: 1 };
  assert.deepEqual(campaign(c), c);
  for (const cap of [null, 0, "1", -1, 1.5])
    assert.throws(() => campaign({ ...c, cap }));
});
test("Stream accepts a single decision outcome and same-origin reservation URL", () => {
  assert.deepEqual(decision({ reason: "Limit sesji" }), {
    reason: "Limit sesji",
  });
  assert.deepEqual(decision({ xml: "<VAST/>" }), { xml: "<VAST/>" });
  for (const invalid of [{}, { xml: 1 }, { xml: "a", reason: "x" }])
    assert.throws(() => decision(invalid));
  const origin = "http://127.0.0.1:4317";
  const url = origin + "/api/impression/70e06fe4-8272-443f-992b-0404388d6a86";
  assert.equal(impressionUrl(url, origin), url);
  for (const invalid of [
    url + "/../reset",
    url + "?",
    url.replace("4317", "3000"),
  ])
    assert.throws(() => impressionUrl(invalid, origin));
  assert.deepEqual(film({ id: "orbita", title: "Orbita" }), {
    id: "orbita",
    title: "Orbita",
  });
  assert.throws(() => film({ title: "Orbita" }));
});
