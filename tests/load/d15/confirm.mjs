import assert from "node:assert/strict";
export async function confirmed(receipts) {
  const ids = new Map();
  const success = new Set();
  for (const receipt of receipts) {
    const { occurrence, placement } = receipt.request().postDataJSON().context;
    assert.ok(typeof occurrence === "string" && occurrence);
    if (ids.has(placement)) assert.equal(ids.get(placement), occurrence);
    ids.set(placement, occurrence);
    let body;
    try {
      body = await receipt.json();
    } catch {
      continue;
    }
    if (
      body.state === "spent" &&
      body.reconciled === true &&
      typeof body.duplicate === "boolean"
    ) {
      if (!body.duplicate) assert.ok(!success.has(placement));
      success.add(placement);
    }
  }
  assert.deepEqual([...ids.keys()], ["pre-roll", "mid-roll", "post-roll"]);
  assert.equal(new Set(ids.values()).size, 3);
  assert.equal(success.size, 3);
  return success.size;
}
