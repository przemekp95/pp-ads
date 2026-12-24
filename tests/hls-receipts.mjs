import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

// Requests are ordered by dispatch, not by the completion of their responses.
export function checkReceipts(slots, attempts) {
  const groups = new Map();
  for (const a of attempts) {
    const id = a.signed.context.occurrence;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(a);
  }
  assert.equal(groups.size, slots.length, "unexpected number of occurrences");
  const ordered = [...groups.values()];
  return slots.map(({ position, signed }, i) => {
    const group = ordered[i];
    assert.ok(group && group.length <= 2, "retry budget exceeded");
    assert.equal(signed.context.placement, position + "-roll");
    for (const a of group)
      assert.ok(isDeepStrictEqual(a.signed, signed), "unexpected signed break");
    if (group.length === 2)
      assert.ok(
        [0, 502, 503, 504].includes(group[0].status),
        "retry without a transient failure",
      );
    const last = group.at(-1);
    assert.equal(last.status, 201);
    assert.equal(last.body.state, "spent");
    assert.equal(last.body.reconciled, true);
    assert.equal(typeof last.body.duplicate, "boolean");
    if (group.length === 1) assert.equal(last.body.duplicate, false);
    return last.body;
  });
}
