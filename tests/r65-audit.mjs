import assert from "node:assert/strict";
export function reconcile(paid, rows, report, [sent, received]) {
  assert.equal(new Set(paid).size, paid.length);
  assert.deepEqual(
    rows.slice().sort(),
    paid.map((id) => [id, "spent", 20000]).sort(),
  );
  assert.equal(report.reconciled, true);
  for (const value of [report.holds, report.count, report.settlements])
    assert.equal(value, paid.length);
  assert.equal(report.spentMicros, paid.length * 20000);
  assert.equal(sent, paid.length * 3);
  assert.equal(sent, received);
}
