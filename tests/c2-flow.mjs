import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { companyFixture } from "../dist/apps/api/c1/company.js";
import { Quotes } from "../dist/apps/api/c1/quotes.js";
import { Moderation, sampleCreative } from "../dist/apps/api/c1/moderation.js";
import { Checkout, SimProvider } from "../dist/apps/api/c1/checkout.js";
import {
  PaymentInbox,
  signedNotice,
} from "../dist/apps/api/c1/payment-inbox.js";
import {
  PaymentLedger,
  provisionPayments,
} from "../dist/apps/api/c1/payments-oracle.js";
import { Reconciler } from "../dist/apps/api/c1/reconcile.js";

async function exercise(c, provider) {
  await provisionPayments(c);
  const ledger = new PaymentLedger(c);
  const a = companyFixture();
  const register = (order) => ledger.register(order);
  const callbacks = {
    receive: (n) => ledger.receive(n),
    reject: (n, p) => ledger.reject(n, p),
    settle: (n, p) => ledger.settle(n, p),
    summary: (id) => ledger.summary(id),
  };
  const recovery = new Reconciler({
    ...callbacks,
    orders: () => ledger.orders(),
    scan: async () => ({ complete: true, payments: provider.all() }),
  });
  const secret = randomBytes(32);
  const inbox = new PaymentInbox({
    ...callbacks,
    secret,
    lookup: async (id) => provider.payment(id),
    order: (id) => ledger.order(id),
  });
  const quotes = new Quotes(a.directory, Date.now, 2300, {
    canCharge: () => recovery.canCharge(),
    summary: callbacks.summary,
  });
  const sample = Buffer.from("synthetic unit test spot");
  const pin = createHash("sha256").update(sample).digest("hex");
  const gate = new Moderation(a.directory, quotes, { read: () => sample }, pin);
  const scope = {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
  };
  const creative = { ...sampleCreative(scope), spot: pin };
  const version = gate.submit(a.campaign, creative);
  gate.review(a.moderator, creative.id, version, true, "ok");
  assert.equal(recovery.canCharge(), false);
  assert.equal((await recovery.reconcile()).ok, true);
  const checkout = new Checkout(quotes, provider, recovery, register);
  function buy(key) {
    const offer = quotes.quote(a.campaign, { ...scope, net: 10000 });
    return quotes.accept(a.finance, {
      quoteId: offer.id,
      version: offer.version,
      key,
    });
  }
  const first = buy("first"),
    second = buy("second"),
    third = buy("third");
  const start = async (order) =>
    checkout.start(a.finance, { orderId: order.id, key: order.id });
  const decide = async (order, requestId) => {
    await quotes.confirm(a.campaign, order.id);
    return gate.decide(a.campaign, {
      id: creative.id,
      version,
      scope,
      requestId,
      orderId: order.id,
      context: "orbita",
    }).fill;
  };
  await register({
    orderId: first.id,
    tenant: a.tenant,
    amount: first.quote.gross,
  });
  const one = await start(first),
    two = await start(second);
  assert.equal(await decide(first, "before"), false);
  recovery.rollback();
  assert.throws(() => buy("blocked"));
  await assert.rejects(start(third));
  assert.equal(provider.lookup(third.id), undefined);
  provider.settle(one.transactionId, "paid");
  const { raw, signature } = signedNotice(
    { eventId: "delivery1", transactionId: one.transactionId },
    secret,
  );
  const notice = await inbox.accept(raw, signature);
  assert.equal(await decide(first, "received"), false);
  assert.equal(await inbox.process(notice), "settled");
  assert.equal(recovery.canCharge(), false);
  assert.equal(await decide(second, "pending"), false);
  provider.settle(two.transactionId, "paid");
  for (let i = 0; i < 2; i++)
    assert.equal((await recovery.reconcile()).ok, true);
  assert.equal(recovery.canCharge(), true);
  assert.equal(await decide(first, "after"), true);
  assert.equal(await decide(first, "after"), false);
  assert.equal(await decide(second, "recovered"), true);
  for (const order of [first, second])
    assert.deepEqual(await ledger.summary(order.id), {
      credit: 12300,
      excess: 0,
    });
  const three = await start(third);
  provider.settle(three.transactionId, "failed");
  const failed = signedNotice(
    { eventId: "delivery3", transactionId: three.transactionId },
    secret,
  );
  const refusal = await inbox.accept(failed.raw, failed.signature);
  assert.equal(await inbox.process(refusal), "failed");
  assert.deepEqual(await ledger.pending(), []);
  assert.equal(await decide(third, "refused"), false);
  assert.equal((await recovery.reconcile()).ok, true);
  console.log(
    "C2 Oracle flow passed: rollback blocked checkout, inbox stayed active, one missed success recovered, 2 x 12300 synthetic credit, zero excess",
  );
}

const stop = await isolatedOracle();
try {
  const c = await db.getConnection();
  try {
    const root = mkdtempSync(join(tmpdir(), "c2-flow-"));
    try {
      const provider = new SimProvider(root);
      try {
        await exercise(c, provider);
      } finally {
        provider.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    await c.close();
  }
} finally {
  await stop();
}
