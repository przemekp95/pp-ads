import assert from "node:assert/strict";
import test from "node:test";
import { amounts, Settlement } from "../apps/api/c1/settlement.js";
const terms = { net: 10000, tax: 2300, taxBps: 2300, cpm: 2000 };
test("synthetic U6 credits no revenue until charge and releases residual at closure", () => {
  const funded = amounts(terms, 0, 0, false);
  assert.equal(funded.availableMicro, 100000000);
  assert.equal(funded.usedNet, 0);
  for (let count = 0; count <= 1000; count++) {
    const b = amounts(terms, 1, count, false);
    assert.equal(
      b.availableMicro + b.reservedMicro + b.usedMicro + b.withdrawnMicro,
      100000000,
    );
    assert.equal(b.usedMicro, count * 20000);
    assert.equal(b.refundGross, 0);
  }
  const closed = amounts(terms, 0, 1000, true);
  assert.equal(closed.usedNet, 2000);
  assert.equal(closed.usedTax, 460);
  assert.equal(closed.refundNet, 8000);
  assert.equal(closed.refundTax, 1840);
  assert.equal(closed.refundGross, 9840);
  assert.equal(closed.withdrawnMicro, 80000000);
  assert.throws(() => amounts(terms, 1, 5000, false));
  assert.throws(() => amounts({ ...terms, tax: 2299 }, 0, 0, false));
  assert.throws(() =>
    amounts({ ...terms, net: Number.MAX_SAFE_INTEGER }, 0, 0, false),
  );
});
test("round once after aggregation, conserve cents", () => {
  const t = { ...terms, cpm: 2500 };
  const b = amounts(t, 0, 3, true);
  assert.equal(b.usedMicro, 75000);
  assert.equal(b.usedNet, 8);
  assert.equal(b.usedTax, 2);
  assert.equal(b.refundGross, 12290);
});
test("two order handles sharing a connection finish rollback before the next operation", async () => {
  const history: string[] = [];
  const c = {
    async execute() {
      history.push("read");
      return { rows: [] };
    },
    async rollback() {
      history.push("rollback");
    },
  } as unknown as import("oracledb").Connection;
  const operations = ["alpha", "beta"].map((tenant) =>
    new Settlement(c, { tenant, orderId: tenant }).summary(),
  );
  await Promise.all(operations.map((p) => assert.rejects(p, /unfunded/)));
  assert.deepEqual(history, ["read", "rollback", "read", "rollback"]);
});
