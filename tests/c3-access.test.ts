import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type db from "oracledb";
import { companyFixture } from "../apps/api/c1/company.js";
import { CompanyResources } from "../apps/api/c1/resources.js";
import { Moderation, sampleCreative } from "../apps/api/c1/moderation.js";
import { Documents } from "../apps/api/c1/documents.js";
import { Quotes } from "../apps/api/c1/quotes.js";
import { amounts, Settlement } from "../apps/api/c1/settlement.js";
import { BillingReport } from "../apps/api/c1/billing-report.js";

const scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
} as const;
function fixture() {
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const quotes = new Quotes(a.directory, Date.now, 2300);
  quotes.reprice(a.operator, scope, 2000);
  const offer = quotes.quote(a.campaign, { ...scope, net: 10000 });
  const order = quotes.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "once",
  });
  return { a, b, quotes, order };
}

test("C3 campaign, spot grant, invoice and correction remain private after revocation and reinvitation", (t) => {
  const { a, b, quotes, order } = fixture();
  const dir = mkdtempSync(join(tmpdir(), "access-"));
  const files = new CompanyResources(a.directory, dir);
  const campaigns = new Moderation(a.directory, quotes, files);
  const creative = sampleCreative(scope);
  const { id } = creative;
  const bytes = Buffer.from("synthetic object");
  files.put(a.campaign, id, bytes);
  const version = campaigns.submit(a.campaign, creative);
  campaigns.review(a.moderator, id, version, true, "ok");
  const token = files.grant(a.finance, id);
  const docs = new Documents(a.directory, dir, (tenant, oid) =>
    tenant === order.tenant && oid === order.id
      ? { ...order.quote, ...amounts(order.quote, 0, 1000, true) }
      : undefined,
  );
  t.after(() => {
    docs.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const issue = (original?: string) => {
    const item = docs.issue(a.finance, {
      orderId: order.id,
      requiresReceipt: true,
      ...(original
        ? { kind: "correction" as const, key: "adjust", original }
        : { kind: "advance" as const, key: "original" }),
    });
    return docs.resolve(a.operator, item.number, "accepted");
  };
  const invoice = issue(),
    correction = issue(invoice.number);
  assert.equal(correction.net, -8000);
  assert.equal(campaigns.report(a.finance, id).approved, true);
  assert.deepEqual(files.download(a.finance, token), bytes);
  for (const item of [invoice, correction])
    assert.deepEqual(docs.download(a.finance, item.number), item);
  function denied(actor: typeof a.finance) {
    assert.throws(
      () => campaigns.report(actor, id),
      /Moderation refused|Access denied/,
    );
    assert.throws(() => files.read(actor, id), /unavailable|Access denied/);
    assert.throws(
      () => files.download(actor, token),
      /unavailable|Access denied/,
    );
    for (const item of [invoice, correction]) {
      assert.throws(
        () => docs.download(actor, item.number),
        /Test document unavailable|Access denied/,
      );
      assert.throws(
        () => docs.history(actor, item.number),
        /Test document unavailable|Access denied/,
      );
    }
  }
  denied(b.finance);
  const user = a.directory.authorize(a.finance, "finance").user;
  a.directory.remove(a.owner, user);
  denied(a.finance);
  const fresh = a.directory.accept(
    a.directory.invite(a.owner, user, "finance"),
    user,
  );
  denied(a.finance);
  assert.throws(() => files.download(fresh, token));
  assert.deepEqual(docs.download(fresh, invoice.number), invoice);
  assert.equal(campaigns.report(fresh, id).approved, true);
  files.put(b.campaign, id, Buffer.from("other"));
  campaigns.submit(b.campaign, creative);
  assert.equal(campaigns.report(b.finance, id).approved, false);
  assert.equal(campaigns.report(fresh, id).approved, true);
});

test("C3 billing matches tenant, order and terms and rechecks access after ledger read", async (t) => {
  const { a, b, quotes, order } = fixture();
  const report = new BillingReport(a.directory, quotes, {} as db.Connection);
  const row = {
    ...order.quote,
    tenant: a.tenant,
    orderId: order.id,
    transactionId: "private",
    ...amounts(order.quote, 0, 1000, true),
  };
  let next = row;
  const read = t.mock.method(Settlement.prototype, "summary", async () => next);
  const get = (actor: typeof a.finance) => report.download(actor, order.id);
  await assert.rejects(get(b.finance), /Quote refused/);
  await assert.rejects(get(a.campaign), /Access denied/);
  assert.equal(read.mock.callCount(), 0);
  const result = await get(a.finance);
  assert.equal(result.usedNet, 2000);
  assert.equal(result.refundNet, 8000);
  assert.ok(!("transactionId" in result));
  for (const mismatch of [
    { tenant: b.tenant },
    { orderId: "other" },
    { cpm: 2500 },
    { taxBps: 0 },
    { net: 5 },
    { tax: 5 },
  ]) {
    next = { ...row, ...mismatch };
    await assert.rejects(get(a.finance), /Billing report unavailable/);
  }
  next = row;
  const pending = get(a.finance);
  const calls = read.mock.callCount();
  a.directory.remove(a.owner, a.directory.authorize(a.finance, "finance").user);
  await assert.rejects(pending, /Access denied/);
  await assert.rejects(get(a.finance), /Access denied/);
  assert.equal(read.mock.callCount(), calls);
  assert.deepEqual(await get(a.owner), result);
});
