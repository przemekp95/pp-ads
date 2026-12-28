import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companyFixture } from "../apps/api/c1/company.js";
import { Checkout, SimProvider } from "../apps/api/c1/checkout.js";
import { Quotes } from "../apps/api/c1/quotes.js";
import { PaymentInbox, signedNotice } from "../apps/api/c1/payment-inbox.js";
import { listenSyntheticPayments } from "../apps/api/c1/payment-http.js";

test("C2 HTTP uses server amount, scoped sessions, raw signatures and no acknowledgement before storage", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-http-"));
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const provider = new SimProvider(dir);
  t.after(() => {
    provider.close();
    rmSync(dir, { recursive: true });
  });
  const gate = { canCharge: () => true };
  const quotes = new Quotes(a.directory, Date.now, 2300, gate);
  const offer = quotes.quote(a.campaign, {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
    net: 10000,
  });
  const order = quotes.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "accept",
  });
  const checkout = new Checkout(quotes, provider, gate, async () => {});
  const secret = randomBytes(32);
  let writes = 0,
    fail = true;
  let start!: () => void, finish!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const stored = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const inbox = new PaymentInbox({
    secret,
    receive: async () => {
      writes++;
      if (fail) throw Error("storage detail");
      start();
      await stored;
    },
    lookup: async (id) => provider.payment(id),
    order: async () => ({
      tenant: a.tenant,
      orderId: order.id,
      amount: offer.gross,
    }),
    reject: assert.fail,
    settle: assert.fail,
  });
  const http = await listenSyntheticPayments(checkout, inbox);
  t.after(() => http.close());
  const auth = http.authorize(a.finance);
  const post = (path: string, body: string, headers: Record<string, string>) =>
    fetch(http.origin + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
      signal: AbortSignal.timeout(3000),
    });
  const input = { orderId: order.id, key: "purchase" };
  const headers = { authorization: auth, origin: http.origin };
  const raw = JSON.stringify(input);
  for (const invalid of [
    {},
    { ...headers, origin: "http://other.invalid" },
    { ...headers, authorization: http.authorize(b.finance) },
  ]) {
    assert.equal((await post("/checkout", raw, invalid)).status, 403);
  }
  assert.equal(
    (await post("/checkout", JSON.stringify({ ...input, amount: 1 }), headers))
      .status,
    400,
  );
  // Synthetic markers only, never actual payment or authentication data.
  const marker = "synthetic-field-must-not-leak";
  for (const field of [
    "card",
    "cvc",
    "blikCode",
    "returnUrl",
    "mode",
    "currency",
  ]) {
    const invalid = await post(
      "/checkout",
      JSON.stringify({ ...input, [field]: marker }),
      headers,
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalid.headers.get("cache-control"), "no-store");
    assert.equal(await invalid.text(), "");
  }
  assert.equal(
    (await post("/checkout?code=" + marker, raw, headers)).status,
    403,
  );
  assert.equal(provider.all().length, 0);
  provider.loseNextReply();
  const timeout = await post("/checkout", raw, headers);
  assert.equal(timeout.status, 503);
  assert.equal(await timeout.text(), "");
  const [persisted] = provider.all();
  assert.equal(persisted.amount, 12300);
  const accepted = await post("/checkout", raw, headers);
  assert.equal(accepted.status, 201);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  const payload = await accepted.json();
  const { transactionId } = payload;
  assert.equal(transactionId, persisted.transactionId);
  assert.equal(provider.all().length, 1);
  assert.deepEqual(payload, {
    orderId: order.id,
    transactionId,
    status: "pending",
    url: "https://sim.invalid/checkout/" + transactionId,
  });
  const forged = await post(
    "/return",
    JSON.stringify({ orderId: order.id, status: "paid" }),
    headers,
  );
  assert.equal(forged.status, 400);
  assert.equal(await forged.text(), "");
  assert.equal(writes, 0);
  assert.equal(provider.payment(transactionId).status, "pending");
  assert.equal(provider.payment(transactionId).amount, 12300);
  provider.settle(transactionId, "paid");
  const returned = await post(
    "/return",
    JSON.stringify({ orderId: order.id }),
    headers,
  );
  assert.deepEqual(await returned.json(), {
    orderId: order.id,
    status: "pending",
  });
  const notice = { transactionId, eventId: "one" };
  const signed = signedNotice(notice, secret);
  const hook = (body = signed.raw.toString(), signature = signed.signature) =>
    post("/notice", body, { "x-sim-signature": signature });
  assert.equal((await hook("x".repeat(4097))).status, 413);
  assert.equal((await hook(signed.raw.toString() + " ")).status, 400);
  assert.equal(
    (await hook(undefined, signedNotice(notice, secret, 0).signature)).status,
    400,
  );
  assert.equal(writes, 0);
  const failed = await hook();
  assert.equal(failed.status, 503);
  assert.equal(await failed.text(), "");
  fail = false;
  let replied = false;
  const pending = hook().then((r) => {
    replied = true;
    return r;
  });
  await started;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(replied, false);
  finish();
  assert.equal((await pending).status, 204);
  assert.equal(writes, 2);
  a.directory.remove(a.owner, a.directory.authorize(a.finance, "finance").user);
  assert.equal(
    (await post("/return", JSON.stringify({ orderId: order.id }), headers))
      .status,
    403,
  );
});
