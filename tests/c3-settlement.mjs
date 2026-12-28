import assert from "node:assert/strict";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import {
  provisionPayments,
  PaymentLedger,
} from "../dist/apps/api/c1/payments-oracle.js";
import {
  Settlement,
  provisionSettlement,
} from "../dist/apps/api/c1/settlement.js";

const terms = { net: 5, tax: 1, cpm: 2500 };
async function fund(c, tenant) {
  const order = { orderId: `order-${tenant}`, tenant, amount: 6 };
  const ledger = new PaymentLedger(c);
  await ledger.register(order);
  const s = new Settlement(c, order);
  await assert.rejects(s.open(terms), /unfunded/);
  for (const suffix of ["credit", "excess"]) {
    const n = {
      eventId: `delivery-${tenant}-${suffix}`,
      transactionId: `tx-${tenant}-${suffix}`,
    };
    await ledger.receive(n);
    await ledger.settle(n, {
      ...order,
      transactionId: n.transactionId,
      status: "paid",
      currency: "PLN",
      account: "pp",
      provider: "sim",
      mode: "sandbox",
    });
  }
  await assert.rejects(s.open({ ...terms, net: 6 }), /mismatched/);
  const funded = await s.open(terms);
  assert.equal(funded.transactionId, `tx-${tenant}-credit`);
  assert.equal(funded.availableMicro, 50000);
  assert.equal(funded.usedNet, 0);
  assert.deepEqual(await s.open(terms), funded);
  await assert.rejects(s.open({ ...terms, cpm: 100 }), /changed/);
  return order;
}
async function exercise(c, peer) {
  await provisionPayments(c);
  await provisionSettlement(c);
  const order = await fund(c, "alpha");
  const a = new Settlement(c, order),
    b = new Settlement(peer, order);
  const other = new Settlement(c, await fund(c, "beta"));
  await assert.rejects(
    new Settlement(c, { ...order, tenant: "beta" }).summary(),
    /unfunded/,
  );
  await assert.rejects(a.link("document", "doc-1"), /not closed/);
  await Promise.all([a.reserve("one"), b.reserve("one")]);
  await assert.rejects(other.reserve("one"), { errorNum: 1 });
  const raced = await Promise.allSettled([
    a.reserve("two"),
    b.reserve("three"),
  ]);
  assert.equal(raced.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    raced.find((r) => r.status === "rejected").reason.message,
    /insufficient/,
  );
  const winner = raced[0].status === "fulfilled" ? "two" : "three";
  await Promise.all([a.release(winner), b.release(winner)]);
  await assert.rejects(a.charge(winner, "no-charge"), /spent/);
  await Promise.all([a.charge("one", "frame-1"), b.charge("one", "frame-1")]);
  await assert.rejects(a.charge("one", "other-frame"), /spent/);
  await assert.rejects(a.release("one"), /spent/);
  await a.reserve("final");
  await assert.rejects(a.charge("final", "frame-1"), { errorNum: 1 });
  assert.equal((await a.summary()).reservedMicro, 25000);
  const [closed, repeated] = await Promise.all([a.close(), b.close()]);
  assert.deepEqual(closed, repeated);
  assert.equal(closed.withdrawnMicro, 25000);
  assert.equal(closed.reservedMicro, 0);
  assert.equal(closed.usedNet, 3);
  assert.equal(closed.usedTax, 1);
  assert.equal(closed.refundGross, 2);
  assert.deepEqual(await b.charge("one", "frame-1"), closed);
  await assert.rejects(a.reserve("late"), /closed/);
  await assert.rejects(b.charge("final", "late"), /closed/);
  await a.link("document", "doc-1");
  await b.link("document", "doc-1");
  await a.link("payout", "bank-1");
  assert.deepEqual(await b.links(), [
    { kind: "document", id: "doc-1" },
    { kind: "payout", id: "bank-1" },
  ]);
  await other.reserve("other");
  await assert.rejects(other.charge("other", "frame-1"), { errorNum: 1 });
  assert.equal((await other.close()).refundGross, 6);
  await assert.rejects(other.link("document", "doc-1"), /conflict/);
  const history = await b.history();
  assert.deepEqual(
    history.map((r) => r.kind),
    ["open", "reserve", "reserve", "release", "charge", "reserve", "close"],
  );
  let reserved = 0,
    used = 0;
  for (const r of history) {
    if (r.kind === "reserve") reserved++;
    if (r.kind === "release" || r.kind === "charge") reserved--;
    if (r.kind === "charge") used++;
    if (r.kind === "close") reserved = 0;
    assert.equal(r.usedMicro, used * 25000);
    assert.equal(r.reservedMicro, reserved * 25000);
    assert.equal(
      r.availableMicro + r.reservedMicro + r.usedMicro + r.withdrawnMicro,
      r.net * 10000,
    );
  }
  await assert.rejects(c.execute("delete from c3_step"), { errorNum: 20001 });
  console.log(
    JSON.stringify({
      scope: "C3 synthetic concurrency",
      history,
      links: await a.links(),
    }),
  );
}

const stop = await isolatedOracle();
try {
  const c = await db.getConnection();
  try {
    const peer = await db.getConnection();
    try {
      await exercise(c, peer);
    } finally {
      await peer.close();
    }
  } finally {
    await c.close();
  }
} finally {
  await stop();
}
