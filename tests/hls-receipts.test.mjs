import test from "node:test";
import assert from "node:assert/strict";
import { checkReceipts } from "./hls-receipts.mjs";
const slot = (position) => ({
  position,
  signed: {
    signature: "private",
    context: { placement: position + "-roll", occurrence: position },
  },
});
const slots = ["pre", "mid", "post"].map(slot);
const ack = (i, status = 201, duplicate = false) => ({
  signed: slots[i].signed,
  status,
  body: { state: "spent", reconciled: true, duplicate },
});
const rest = [ack(1), ack(2)];
test("three breaks, four attempts after one lost acknowledgement", () => {
  for (const status of [0, 503])
    for (const duplicate of [true, false]) {
      assert.equal(
        checkReceipts(slots, [ack(0, status), ack(0, 201, duplicate), ...rest])
          .length,
        3,
      );
    }
  assert.equal(checkReceipts(slots, [ack(0), ...rest]).length, 3);
  assert.deepEqual(checkReceipts([], []), []);
});
test("reject extra success, wrong occurrence, incomplete, unconfirmed or unsafe retry", () => {
  for (const attempts of [
    [ack(0), ack(0, 201, true), ...rest],
    [ack(0, 201, true), ...rest],
    [ack(0, 400), ack(0), ...rest],
    [ack(0, 503), ack(0, 503), ack(0), ...rest],
    [ack(0, 503), ...rest],
    [ack(0), ack(2)],
    [ack(0), ack(2), ack(1)],
    [
      ack(0),
      {
        ...ack(1),
        body: { state: "spent", duplicate: false, reconciled: false },
      },
      ack(2),
    ],
    [
      ack(0, 503),
      { ...ack(0), signed: { ...slots[0].signed, signature: "other" } },
      ...rest,
    ],
  ])
    assert.throws(() => checkReceipts(slots, attempts));
});
