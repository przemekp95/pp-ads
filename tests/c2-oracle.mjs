import assert from "node:assert/strict";
import db from "oracledb";
import {
  PaymentLedger,
  provisionPayments,
} from "../dist/apps/api/c1/payments-oracle.js";
import { isolatedOracle } from "../infra/federation/oracle.mjs";

const order = { orderId: "order-1", tenant: "alpha", amount: 100000000 };
const first = { eventId: "delivery-1", transactionId: "capture-1" };
const second = { eventId: "delivery-2", transactionId: "capture-2" };
function paid(n) {
  return {
    ...order,
    transactionId: n.transactionId,
    provider: "sim",
    account: "pp",
    mode: "sandbox",
    status: "paid",
    currency: "PLN",
  };
}
const rejected = [
  { provider: "other" },
  { account: "other" },
  { mode: "live" },
  { currency: "USD" },
  { status: "pending" },
  { status: "failed" },
  { transactionId: "other" },
  { amount: 1.5 },
];
function failed(n) {
  return { ...paid(n), status: "failed" };
}
async function guards() {
  let calls = 0;
  const ledger = new PaymentLedger({
    execute: async () => {
      calls++;
      throw Error("unexpected SQL");
    },
    rollback: async () => {},
  });
  for (const patch of rejected)
    await assert.rejects(ledger.settle(first, { ...paid(first), ...patch }));
  for (const patch of rejected)
    await assert.rejects(
      ledger.reject(first, {
        ...failed(first),
        ...(patch.status === "failed" ? { status: "paid" } : patch),
      }),
    );
  await assert.rejects(ledger.receive({ ...first, eventId: " " }));
  await assert.rejects(ledger.register({ ...order, amount: 0 }));
  assert.equal(calls, 0);
  const retry = new PaymentLedger({
    async execute(sql, input) {
      if (sql.startsWith("insert"))
        throw Object.assign(Error("duplicate"), { errorNum: 1 });
      if (sql.startsWith("select order_id"))
        return { rows: [[order.orderId, order.tenant, order.amount]] };
      return {
        rows:
          input.amount === order.amount && input.tenant === order.tenant
            ? [[1]]
            : [],
      };
    },
    async commit() {},
    async rollback() {},
  });
  await retry.register(order);
  await assert.rejects(retry.register({ ...order, amount: 1 }));
  assert.deepEqual(await retry.orders(), [order]);
  console.log("C2 ledger input guards passed without database");
}
async function lostAck(operation) {
  await operation;
  throw new DOMException("response lost after commit", "TimeoutError");
}
async function proof() {
  const stop = await isolatedOracle();
  let c, worker;
  const restart = async () => {
    if (c) await c.close({ drop: true });
    c = await db.getConnection();
    return new PaymentLedger(c);
  };
  try {
    let ledger = await restart();
    await provisionPayments(c);
    await ledger.register(order);
    const other = { ...order, orderId: "order-2", tenant: "bravo" };
    await ledger.register(other);
    await ledger.register({ ...order });
    await assert.rejects(ledger.register({ ...order, amount: 1 }));
    await assert.rejects(ledger.register({ ...order, tenant: other.tenant }));
    assert.deepEqual(await ledger.order(order.orderId), order);
    const before = { credit: 0, excess: 0 },
      funded = { credit: order.amount, excess: 0 },
      overpaid = { ...funded, excess: order.amount };
    await assert.rejects(ledger.settle(first, paid(first)));
    await lostAck(ledger.receive(first)).catch((error) =>
      assert.equal(error.name, "TimeoutError"),
    );
    ledger = await restart();
    assert.deepEqual(await ledger.orders(), [order, other]);
    assert.deepEqual(await ledger.pending(), [first]);
    await assert.rejects(ledger.receive({ ...second, eventId: first.eventId }));
    for (const patch of [
      ...rejected,
      { amount: order.amount + 1 },
      { tenant: "bravo" },
      { orderId: "missing" },
      { orderId: other.orderId },
    ])
      await assert.rejects(ledger.settle(first, { ...paid(first), ...patch }));
    assert.deepEqual(await ledger.summary(order.orderId), before);
    // Abort the last statement of settlement, after the journal insert.
    await c.execute(`create trigger c2_abort before update on c2_inbox
 begin raise_application_error(-20002,'synthetic failure'); end;`);
    await assert.rejects(ledger.settle(first, paid(first)), {
      errorNum: 20002,
    });
    await c.execute("drop trigger c2_abort");
    assert.deepEqual(await ledger.pending(), [first]);
    assert.deepEqual(await ledger.summary(order.orderId), before);
    await lostAck(ledger.settle(first, paid(first))).catch((error) =>
      assert.equal(error.name, "TimeoutError"),
    );
    ledger = await restart();
    assert.deepEqual(await ledger.summary(order.orderId), funded);
    assert.deepEqual(await ledger.pending(), []);
    worker = await db.getConnection();
    const peer = new PaymentLedger(worker);
    for (let i = 0; i < 100; i++) {
      const repeated = { ...first, eventId: `repeat-${100 - i}` };
      await Promise.all([peer.receive(first), ledger.receive(repeated)]);
      await Promise.all([
        peer.settle(first, paid(first)),
        ledger.settle(repeated, paid(first)),
      ]);
    }
    await assert.rejects(ledger.settle(first, { ...paid(first), ...other }));
    await assert.rejects(
      ledger.settle(first, { ...paid(first), status: "failed" }),
    );
    assert.deepEqual(await ledger.summary(order.orderId), funded);
    assert.deepEqual(await ledger.summary(other.orderId), before);
    await Promise.all([peer.receive(second), ledger.receive(second)]);
    await Promise.all([
      peer.settle(second, paid(second)),
      ledger.settle(second, paid(second)),
    ]);
    ledger = await restart();
    assert.deepEqual(await ledger.pending(), []);
    assert.deepEqual(await ledger.summary(order.orderId), overpaid);
    const refused = { eventId: "declined", transactionId: "capture-3" };
    const duplicate = { ...refused, eventId: "declined-again" };
    await assert.rejects(
      ledger.reject(refused, failed(refused)),
      /missing receipt/,
    );
    await ledger.receive(refused);
    await ledger.receive(duplicate);
    await assert.rejects(
      ledger.reject(refused, { ...failed(refused), amount: 1 }),
      /order mismatch/,
    );
    await assert.rejects(
      ledger.reject(first, failed(first)),
      /conflicting outcome/,
    );
    await Promise.all([
      ledger.reject(refused, failed(refused)),
      peer.reject(duplicate, failed(duplicate)),
    ]);
    ledger = await restart();
    await ledger.reject(refused, failed(refused));
    await assert.rejects(
      ledger.settle(duplicate, paid(duplicate)),
      /conflicting outcome/,
    );
    await assert.rejects(
      ledger.reject(refused, { ...failed(refused), ...other }),
      /conflicting outcome/,
    );
    assert.deepEqual(await ledger.pending(), []);
    assert.deepEqual(await ledger.summary(order.orderId), overpaid);
    assert.deepEqual(
      (await c.execute("select count(*) from c2_inbox where settled=2")).rows,
      [[2]],
    );
    await assert.rejects(
      c.execute("update c2_inbox set settled=1 where settled=2"),
      { errorNum: 20001 },
    );
    await assert.rejects(c.execute("delete from c2_outcome"), {
      errorNum: 20001,
    });
    const legs = (
      await c.execute(`select t.tx_id,t.debit_code,o.amount from c2_transfer t join c2_order o on t.order_id=o.order_id
 union all select t.tx_id,t.credit_code,-o.amount from c2_transfer t join c2_order o on t.order_id=o.order_id
 order by 1,2`)
    ).rows;
    assert.deepEqual(legs, [
      [first.transactionId, "cash", order.amount],
      [first.transactionId, "credit", -order.amount],
      [second.transactionId, "cash", order.amount],
      [second.transactionId, "excess", -order.amount],
    ]);
    const count = (
      await c.execute("select count(*) from c2_inbox where settled=1")
    ).rows[0][0];
    assert.equal(count, 102);
    await assert.rejects(c.execute("delete from c2_transfer"), {
      errorNum: 20001,
    });
    console.log(
      JSON.stringify({
        scope: "C2 synthetic",
        before,
        funded,
        overpaid,
        count,
        legs,
        restarts: 4,
        failedReceipts: 2,
        rollback: true,
      }),
    );
  } finally {
    try {
      await worker?.close();
      await c?.close();
    } finally {
      await stop();
    }
  }
}
await guards();
if (process.argv.length === 2) await proof();
else assert.deepEqual(process.argv.slice(2), ["--guards-only"]);
