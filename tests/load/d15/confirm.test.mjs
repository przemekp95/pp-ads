import test from "node:test";
import assert from "node:assert/strict";
import { confirmed } from "./confirm.mjs";
const response = (placement, duplicate = false, occurrence = placement) => ({
  request: () => ({
    postDataJSON: () => ({ context: { placement, occurrence } }),
  }),
  json: async () => ({ state: "spent", reconciled: true, duplicate }),
});
const sequence = (extra) => [
  response("pre-roll"),
  response("mid-roll"),
  extra,
  response("post-roll"),
];
test("same mid-roll replay counts once", async () => {
  assert.equal(await confirmed(sequence(response("mid-roll", true))), 3);
});
test("reject two fresh debits or replacement occurrence", async () => {
  await assert.rejects(confirmed(sequence(response("mid-roll"))));
  await assert.rejects(
    confirmed(sequence(response("mid-roll", true, "other"))),
  );
});
