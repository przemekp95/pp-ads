import test from "node:test";
import assert from "node:assert/strict";
import { Reconciler } from "../apps/api/c1/reconcile.js";
import type {
  Notice,
  Payment,
  PayOrder,
} from "../apps/api/c1/payment-types.js";

const order: PayOrder = { orderId: "order1", tenant: "alpha", amount: 12300 };
const success: Payment = {
  ...order,
  transactionId: "transaction1",
  account: "pp",
  provider: "sim",
  currency: "PLN",
  mode: "sandbox",
  status: "paid",
};
function waitForSignal() {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function setup() {
  const orders = [order];
  const scan = { complete: true, payments: [success] };
  const events = new Map<string, string>();
  const paid = new Set<string>();
  const balance = { credit: 0, excess: 0 };
  const source = {
    orders: async () => orders,
    scan: async () => scan,
    receive: async (n: Notice) => {
      events.set(n.eventId, n.transactionId);
    },
    settle: async (n: Notice, p: Payment) => {
      assert.equal(events.get(n.eventId), p.transactionId);
      if (!paid.has(p.transactionId)) {
        paid.add(p.transactionId);
        if (balance.credit) balance.excess += p.amount;
        else balance.credit = p.amount;
      }
    },
    summary: async () => balance,
  };
  const gate = new Reconciler(source);
  return { gate, source, events, paid, balance, scan, orders };
}
test("missing webhook, uncertain acknowledgement, retry, second success and restart", async () => {
  const { gate, source, events, paid, balance, scan } = setup();
  assert.equal(gate.canCharge(), false);
  const commit = source.settle;
  source.settle = async (n, p) => {
    await commit(n, p);
    throw Error("private failure");
  };
  assert.equal((await gate.reconcile()).ok, false);
  assert.equal(gate.canCharge(), false);
  assert.equal(balance.credit, 12300);
  source.settle = commit;
  const next = new Reconciler(source);
  assert.equal(next.canCharge(), false);
  assert.equal((await next.reconcile()).ok, true);
  assert.equal(events.size, 1);
  assert.equal(paid.size, 1);
  scan.payments.push({ ...success, transactionId: "transaction2" });
  assert.equal((await next.reconcile()).ok, true);
  assert.deepEqual(balance, { credit: 12300, excess: 12300 });
  assert.equal(next.canCharge(), true);
  assert.ok(!JSON.stringify(gate.history()).includes("private failure"));
});
test("unresolved snapshots, duplicates and mismatches never release the gate", async () => {
  const { gate, events, scan, orders, balance } = setup();
  scan.complete = false;
  assert.ok(!(await gate.reconcile()).ok);
  scan.complete = true;
  orders.push(order);
  assert.ok(!(await gate.reconcile()).ok);
  orders.pop();
  for (const patch of [
    { amount: 12301 },
    { amount: NaN },
    { tenant: "other" },
    { currency: "EUR" },
    { account: "bad" },
    { mode: "live" },
    { provider: "unknown" },
    { transactionId: "bad id" },
    { orderId: "other" },
  ]) {
    scan.payments = [{ ...success, ...patch }];
    assert.ok(!(await gate.reconcile()).ok);
    assert.equal(gate.canCharge(), false);
  }
  scan.payments = [success, success];
  assert.ok(!(await gate.reconcile()).ok);
  assert.equal(events.size, 0);
  scan.payments = [{ ...success, status: "failed" }];
  assert.ok((await gate.reconcile()).ok);
  balance.credit = 1;
  assert.equal((await gate.reconcile()).ok, false);
  assert.equal(gate.canCharge(), false);
});
test("delayed success and periodic recovery, rollback invalidates a concurrent attempt", async () => {
  const { source, gate, scan, events } = setup();
  scan.payments = [{ ...success, status: "pending" }];
  assert.equal((await gate.reconcile()).ok, true);
  scan.payments = [success];
  const done = waitForSignal();
  const entered = waitForSignal();
  const settle = source.settle;
  source.settle = async (n, p) => {
    entered.resolve();
    await done.promise;
    await settle(n, p);
  };
  const first = gate.reconcile();
  const duplicate = gate.reconcile();
  await entered.promise;
  gate.rollback();
  done.resolve();
  assert.equal((await first).ok, false);
  assert.equal((await duplicate).ok, false);
  assert.equal(gate.canCharge(), false);
  const stop = gate.poll(10);
  try {
    for (let i = 0; i < 100 && !gate.canCharge(); i++)
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(gate.canCharge(), true);
    assert.equal(events.size, 1);
    gate.rollback();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(gate.canCharge(), false);
  } finally {
    stop();
  }
});
test("changed order set, transaction set or failed source cannot reopen checkout", async () => {
  for (const kind of ["add-order", "add-transaction", "throw"]) {
    const { gate, source, scan, orders } = setup();
    const settle = source.settle;
    source.settle = async (n, p) => {
      await settle(n, p);
      if (kind === "add-order") orders.push({ ...order, orderId: "later" });
      else if (kind === "add-transaction")
        scan.payments.push({ ...success, transactionId: "later" });
      else throw Error("unavailable");
    };
    assert.equal((await gate.reconcile()).ok, false);
    assert.equal(gate.canCharge(), false);
  }
});
test("no provider entry permits only an unstarted zero balance, including the final scan", async () => {
  const { gate, balance, source, scan } = setup();
  scan.payments = [];
  assert.equal((await gate.reconcile()).ok, true);
  balance.credit = order.amount;
  assert.equal((await gate.reconcile()).ok, false);
  balance.credit = 0;
  let calls = 0;
  source.scan = async () => {
    if (++calls === 2) balance.credit = 1;
    return scan;
  };
  assert.equal((await gate.reconcile()).ok, false);
  assert.equal(gate.canCharge(), false);
});
