import assert from "node:assert/strict";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { companyFixture } from "../dist/apps/api/c1/company.js";
import { Quotes } from "../dist/apps/api/c1/quotes.js";
import {
  PaymentLedger,
  provisionPayments,
} from "../dist/apps/api/c1/payments-oracle.js";
import {
  Settlement,
  provisionSettlement,
} from "../dist/apps/api/c1/settlement.js";
import { BillingReport } from "../dist/apps/api/c1/billing-report.js";

async function exercise(c) {
  await provisionPayments(c);
  await provisionSettlement(c);
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const quotes = new Quotes(a.directory, Date.now, 2300);
  const scope = {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
  };
  quotes.reprice(a.operator, scope, 2000);
  const offer = quotes.quote(a.campaign, { ...scope, net: 10000 });
  const order = quotes.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "once",
  });
  const key = { tenant: order.tenant, orderId: order.id };
  const ledger = new PaymentLedger(c);
  const pay = { ...key, amount: offer.gross };
  await ledger.register(pay);
  const notice = { eventId: "delivery", transactionId: "capture" };
  await ledger.receive(notice);
  await ledger.settle(notice, {
    ...pay,
    transactionId: notice.transactionId,
    provider: "sim",
    account: "pp",
    mode: "sandbox",
    currency: "PLN",
    status: "paid",
  });
  const settlement = new Settlement(c, key);
  await settlement.open(order.quote);
  await settlement.reserve("test-slot");
  await settlement.charge("test-slot", "test-event");
  const closed = await settlement.close();
  const reports = new BillingReport(a.directory, quotes, c);
  const get = (actor) => reports.download(actor, order.id);
  const original = await get(a.finance);
  assert.equal(original.closed, true);
  assert.equal(original.usedNet, 2);
  assert.equal(original.refundNet, 9998);
  assert.equal(original.refundGross, closed.refundGross);
  await assert.rejects(get(b.finance), /Quote refused/);
  await assert.rejects(get(a.reader), /Access denied/);
  const inflight = get(a.finance);
  const user = a.directory.authorize(a.finance, "finance").user;
  a.directory.remove(a.owner, user);
  await assert.rejects(inflight, /Access denied/);
  await assert.rejects(get(a.finance), /Access denied/);
  const fresh = a.directory.accept(
    a.directory.invite(a.owner, user, "finance"),
    user,
  );
  await assert.rejects(get(a.finance), /Access denied/);
  assert.deepEqual(await get(fresh), original);
  assert.deepEqual(await settlement.summary(), closed);
  console.log(
    "C3 synthetic billing report: one charge, foreign, reader and stale sessions denied, unchanged closure",
  );
}

const stop = await isolatedOracle();
try {
  const c = await db.getConnection();
  try {
    await exercise(c);
  } finally {
    await c.close();
  }
} finally {
  await stop();
}
