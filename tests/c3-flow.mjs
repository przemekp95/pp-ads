import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import {
  CompanyDirectory,
  companyFixture,
} from "../dist/apps/api/c1/company.js";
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

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { CompanyResources } from "../dist/apps/api/c1/resources.js";
import {
  Settlement,
  provisionSettlement,
} from "../dist/apps/api/c1/settlement.js";
import { Documents } from "../dist/apps/api/c1/documents.js";
import {
  EvidenceClaims as Claims,
  openDispute,
} from "../dist/apps/api/c1/dispute.js";
import { reconcilePayouts } from "../dist/apps/api/c1/payouts.js";
import { inBrowser, firstFrames } from "./c3-browser.mjs";
const scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
};
const sha = (data) => createHash("sha256").update(data).digest("hex");
export function reconcile(payment, refund) {
  const day = "2026-03-27",
    currency = "PLN";
  const row = (kind, amount) => ({
    id: kind,
    kind,
    amount,
    currency,
    operationDay: day,
    settlementDay: day,
    bucket: "available",
  });
  const transfer = { id: "payout", amount: 2460, currency, settlementDay: day };
  const statement = {
    day,
    owner: "finance",
    opening: { available: 0, pending: 0 },
    closing: { available: 0, pending: 0 },
    ledger: [
      row("capture", payment.amount),
      row("refund", refund),
      row("payout", payment.amount - refund),
    ],
    provider: [row("capture", 12300), row("refund", 9840), row("payout", 2460)],
    payouts: [transfer],
    bank: [{ ...transfer }],
  };
  const result = reconcilePayouts(statement);
  assert.equal(result.ok, true);
  statement.bank[0].amount--;
  const control = reconcilePayouts(statement);
  assert.equal(control.ok, false);
  assert.deepEqual(control.issues, ["bank mismatch payout"]);
  assert.deepEqual(control.alert, {
    team: "finance",
    owner: "finance",
    dueDay: "2026-03-30",
  });
  return {
    source: "synthetic-sandbox",
    transfer,
    result,
    oneGroszShort: control,
  };
}
async function account(
  root,
  s,
  provider,
  order,
  a,
  b,
  files,
  creative,
  claims,
) {
  const summary = await s.summary();
  assert.deepEqual(
    [
      summary.closed,
      summary.usedNet,
      summary.usedTax,
      summary.refundNet,
      summary.refundTax,
    ],
    [true, 2000, 460, 8000, 1840],
  );
  const docs = new Documents(a.directory, root, (tenant, id) =>
    tenant === a.tenant && id === order.id ? summary : undefined,
  );
  try {
    const issue = async (kind, original) => {
      const input = {
        orderId: order.id,
        key: kind,
        kind,
        requiresReceipt: true,
        ...(original ? { original } : {}),
      };
      const { number } = docs.issue(a.finance, input);
      const doc = docs.resolve(a.operator, number, "accepted");
      await s.link("document", number);
      return doc;
    };
    const original = await issue("final");
    const correction = await issue("correction", original.number);
    const payment = provider.lookup(order.id);

    const values = {
      net: -correction.net,
      tax: -correction.tax,
      gross: -correction.tax - correction.net,
    };
    claims.registerCorrection(
      { id: correction.number, orderId: order.id, tenant: a.tenant, ...values },
      summary.refundGross,
    );
    claims.refund(a.finance, {
      id: "refund1",
      correctionId: correction.number,
      ...values,
    });
    claims.approve(a.refund, "refund1");
    claims.confirm(a.operator, "refund1", "succeeded");
    const { refunded } = claims.snapshot(a.finance);
    assert.equal(refunded, 9840);
    const payoutProof = reconcile(payment, refunded);
    await s.link("payout", payoutProof.transfer.id);
    assert.equal((await s.links()).length, 3);
    const grant = files.grant(a.finance, creative.id);
    assert.deepEqual(docs.download(a.finance, original.number), original);
    assert.equal(files.report(a.finance).length, 1);
    a.directory.remove(a.owner, "finance");
    for (const actor of [a.finance, b.finance]) {
      assert.throws(() => files.download(actor, grant));
      assert.throws(() => files.read(actor, creative.id));
      assert.throws(() => docs.download(actor, original.number));
      assert.throws(() => docs.download(actor, correction.number));
    }
    assert.throws(() => files.report(a.finance));
    assert.deepEqual(files.report(b.finance), []);
    return {
      usedNet: summary.usedNet,
      refunded,
      documents: 2,
      payout: payoutProof.transfer.amount,
      payoutProof,
    };
  } finally {
    docs.close();
  }
}

async function exercise(
  { company, step, actions, version: browser },
  root,
  provider,
  restart,
  driver,
) {
  const directory = new CompanyDirectory();
  const register = (name) => companyFixture(name, directory);
  const { company: a, page } = await company(
    driver?.tenant ?? "alpha",
    register,
  );
  const { company: b } = await company("beta", register);
  const files = new CompanyResources(directory, root);
  const creative = sampleCreative(scope);
  const spot = readFileSync(".local/media/spot.webm");
  assert.equal(sha(spot), creative.spot);
  let claims;
  let c = await db.getConnection();
  try {
    await provisionPayments(c);
    await provisionSettlement(c);
    const ledger = new PaymentLedger(c);
    const recovery = new Reconciler({
      orders: () => ledger.orders(),
      scan: async () => ({ complete: true, payments: provider.all() }),
      receive: (n) => ledger.receive(n),
      settle: (n, p) => ledger.settle(n, p),
      summary: (id) => ledger.summary(id),
    });
    assert.equal((await recovery.reconcile()).ok, true);
    const q = new Quotes(directory, Date.now, 2300, {
      canCharge: () => recovery.canCharge(),
      summary: (id) => ledger.summary(id),
    });
    let guarded;
    const mod = new Moderation(
      directory,
      {
        consume: (...args) => guarded?.consume(...args) ?? false,
      },
      files,
    );
    q.reprice(a.operator, scope, 2000);
    const version = await step(page, "Zgłoś spot", () => {
      files.put(a.campaign, creative.id, spot);
      return mod.submit(a.campaign, creative);
    });
    await step(page, "Moderuj", () =>
      mod.review(a.moderator, creative.id, version, true, "ok"),
    );
    const offer = q.quote(a.campaign, { ...scope, net: 10000 });
    const order = await step(page, "Akceptuj ofertę", () =>
      q.accept(a.finance, {
        quoteId: offer.id,
        version: offer.version,
        key: "once",
      }),
    );
    const checkout = new Checkout(q, provider, recovery, (o) =>
      ledger.register(o),
    );
    const session = await step(page, "Symuluj płatność", () =>
      checkout.start(a.finance, { orderId: order.id, key: "payment" }),
    );
    provider.settle(session.transactionId, "paid");
    const secret = randomBytes(32);
    const inbox = new PaymentInbox({
      secret,
      receive: (n) => ledger.receive(n),
      lookup: async (id) => provider.payment(id),
      order: (id) => ledger.order(id),
      settle: (n, p) => ledger.settle(n, p),
      reject: (n, p) => ledger.reject(n, p),
    });
    const { raw, signature } = signedNotice(
      { eventId: "delivery", transactionId: session.transactionId },
      secret,
    );
    assert.equal(
      await inbox.process(await inbox.accept(raw, signature)),
      "settled",
    );
    assert.equal(await q.confirm(a.campaign, order.id), true);
    const options = { dir: root, key: randomBytes(32) };
    const payment = provider.lookup(order.id);
    const reopen = () => new Claims(directory, payment, Date.now, options);
    claims = reopen();
    let evidence;
    guarded = claims.guard(q);
    const key = { tenant: a.tenant, orderId: order.id };
    const s = new Settlement(c, key);
    await s.open(order.quote);
    const frames = await (driver?.firstFrames ?? firstFrames)(
      page,
      files.read(a.campaign, creative.id),
      1000,
      async (id) => {
        assert.equal(
          mod.decide(a.campaign, {
            id: creative.id,
            version,
            scope,
            context: "orbita",
            requestId: id,
            orderId: order.id,
          }).fill,
          true,
        );
        await s.reserve(id);
      },
      async (id, event) => {
        await s.charge(id, event);
        if (!evidence) {
          const request = {
            id: "case1",
            deadline: Date.now() + 60000,
            amount: 12300,
            deliveryIds: [event],
          };
          const submit = (data) => openDispute(claims, q, s, a.finance, data);
          await assert.rejects(
            submit({ ...request, deliveryIds: ["unknown-event"] }),
          );
          assert.equal(claims.snapshot(a.finance).disputes.length, 0);
          evidence = await submit(request);
          assert.equal(evidence.order.id, order.id);
          assert.equal(evidence.deliveries[0].eventId, event);
          assert.equal(evidence.deliveries[0].occurrence, id);
          assert.deepEqual(await submit(request), evidence);
          assert.equal(claims.snapshot(a.finance).disputes.length, 1);
          assert.equal(
            mod.decide(a.campaign, {
              id: creative.id,
              version,
              scope,
              context: "orbita",
              requestId: "hold",
              orderId: order.id,
            }).fill,
            false,
          );
          claims.resolve(a.operator, "case1", "won", 0);
        }
      },
      payment,
    );
    assert.equal(frames, 1000);
    await driver?.end();
    await s.close();
    const before = await s.history();
    assert.equal(before.filter((x) => x.kind === "charge").length, frames);
    assert.ok(evidence);
    await driver?.before(c, before);
    const snapshot = claims.snapshot(a.finance);
    claims.close();
    await c.close();
    c = undefined;
    const stamps = await restart();
    c = await db.getConnection();
    claims = reopen();
    assert.deepEqual(claims.snapshot(a.finance), snapshot);
    const restored = new Settlement(c, key);
    assert.deepEqual(await restored.history(), before);
    const u5 = await driver?.after(c, before, restored);
    const result = await account(
      root,
      restored,
      provider,
      order,
      a,
      b,
      files,
      creative,
      claims,
    );
    if (driver) u5.denials = await driver.final(c, before, restored);
    return {
      browser,
      u5,
      actions,
      frames,
      stamps,
      caseEvidenceHash: sha(JSON.stringify(evidence)),
      history: before,
      historyHash: sha(JSON.stringify(before)),
      ...result,
    };
  } finally {
    claims?.close();
    await c?.close();
  }
}
export async function runC3(driver) {
  let restart;
  const stop = await isolatedOracle((login) => {
    restart = login.restart;
  });
  try {
    const root = mkdtempSync(join(tmpdir(), "u6-"));
    try {
      const provider = new SimProvider(root);
      try {
        await inBrowser(async (ctx) => {
          const result = await exercise(ctx, root, provider, restart, driver);
          const dir = mkdtempSync(".local/c3-");
          writeFileSync(join(dir, "proof.json"), JSON.stringify(result), {
            mode: 0o600,
          });
          console.log(dir, result.frames, result.historyHash, result.refunded);
        });
      } finally {
        provider.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  } finally {
    await stop();
  }
}
if (import.meta.main) await runC3();
