import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { companyFixture } from "../dist/apps/api/c1/company.js";
import { Quotes } from "../dist/apps/api/c1/quotes.js";
import { Checkout, SimProvider } from "../dist/apps/api/c1/checkout.js";
import {
  PaymentInbox,
  signedNotice,
} from "../dist/apps/api/c1/payment-inbox.js";
import { listenSyntheticPayments } from "../dist/apps/api/c1/payment-http.js";
import {
  PaymentLedger,
  provisionPayments,
} from "../dist/apps/api/c1/payments-oracle.js";
import { Reconciler } from "../dist/apps/api/c1/reconcile.js";

async function exercise(provider, restart) {
  const secret = randomBytes(32);
  const a = companyFixture();
  let connection = await db.getConnection(),
    http;
  try {
    await provisionPayments(connection);
    let ledger = new PaymentLedger(connection);
    const ports = {
      receive: (n) => ledger.receive(n),
      settle: (n, p) => ledger.settle(n, p),
      summary: (id) => ledger.summary(id),
      orders: () => ledger.orders(),
      scan: async () => ({ complete: true, payments: provider.all() }),
    };
    let gate = new Reconciler(ports);
    assert.equal((await gate.reconcile()).ok, true);
    const access = {
      canCharge: () => gate.canCharge(),
      summary: ports.summary,
    };
    const quotes = new Quotes(a.directory, Date.now, 2300, access);
    const checkout = new Checkout(quotes, provider, access, (o) =>
      ledger.register(o),
    );
    const inbox = new PaymentInbox({
      ...ports,
      secret,
      lookup: async (id) => provider.payment(id),
      order: (id) => ledger.order(id),
      reject: (n, p) => ledger.reject(n, p),
    });
    http = await listenSyntheticPayments(checkout, inbox);
    const authorization = http.authorize(a.finance);
    function post(path, body, headers) {
      return fetch(http.origin + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(6000),
      });
    }
    function buy(key) {
      const offer = quotes.quote(a.campaign, {
        placement: "pre-roll",
        format: "video",
        period: "day",
        targeting: "all",
        net: 10000,
      });
      return quotes.accept(a.finance, {
        key,
        quoteId: offer.id,
        version: offer.version,
      }).id;
    }
    const start = (orderId) =>
      post("/checkout", JSON.stringify({ orderId, key: orderId }), {
        origin: http.origin,
        authorization,
      });
    const hook = async (notice) => {
      const { raw, signature } = signedNotice(notice, secret);
      return (await post("/notice", raw, { "x-sim-signature": signature }))
        .status;
    };
    const first = buy("first"),
      missing = buy("missing"),
      blocked = buy("blocked");
    const open = async (id) => {
      const response = await start(id);
      assert.equal(response.status, 201);
      return (await response.json()).transactionId;
    };
    const tx = await open(first),
      late = await open(missing);
    const older = { transactionId: tx, eventId: "one" },
      newer = { transactionId: tx, eventId: "two" };
    gate.rollback();
    assert.equal((await start(blocked)).status, 403);
    await connection.execute(
      "create trigger c2_reject_write before insert on c2_inbox begin raise_application_error(-20004,'reject'); end;",
    );
    assert.equal(await hook(newer), 503);
    assert.deepEqual(await ledger.pending(), []);
    await connection.execute("drop trigger c2_reject_write");
    assert.equal(await hook(newer), 204);
    assert.deepEqual(await ledger.pending(), [newer]);
    assert.equal(await inbox.process(newer), "pending");
    assert.equal(await quotes.confirm(a.campaign, first), false);
    provider.settle(tx, "paid");
    assert.deepEqual(await Promise.all([hook(older), hook(older)]), [204, 204]);
    assert.equal(await inbox.process(older), "settled");
    assert.deepEqual(await ledger.pending(), [newer]);
    const funded = { credit: 12300, excess: 0 };
    assert.deepEqual(await ledger.summary(first), funded);
    await connection.close();
    connection = undefined;
    const stamps = await restart();
    connection = await db.getConnection();
    ledger = new PaymentLedger(connection);
    gate = new Reconciler(ports);
    assert.equal((await start(blocked)).status, 403);
    assert.equal(provider.lookup(blocked), undefined);
    assert.deepEqual(await ledger.summary(first), funded);
    const pending = await ledger.pending();
    assert.deepEqual(pending, [newer]);
    assert.equal(await inbox.process(pending[0]), "settled");
    provider.settle(late, "paid");
    const recovery = await gate.reconcile();
    assert.equal(recovery.ok, true);
    assert.equal(recovery.checked, 2);
    assert.deepEqual(await ledger.pending(), []);
    for (const id of [first, missing]) {
      assert.deepEqual(await ledger.summary(id), funded);
      assert.ok(await quotes.confirm(a.campaign, id));
    }
    assert.deepEqual(
      (
        await connection.execute(
          "select debit_code,credit_code,count(*) from c2_transfer group by debit_code,credit_code",
        )
      ).rows,
      [["cash", "credit", 2]],
    );
    assert.deepEqual(
      (
        await connection.execute(
          "select count(*) from c2_inbox where settled=1 and event_id in ('one','two')",
        )
      ).rows,
      [[2]],
    );
    console.log({
      stamps,
      failedWrite: 503,
      firstCredit: 12300,
      recoveredCredit: 12300,
      excess: 0,
      checked: recovery.checked,
    });
  } finally {
    await http?.close();
    await connection?.close();
  }
}
const stop = await isolatedOracle(async ({ restart }) => {
  const dir = mkdtempSync(join(tmpdir(), "c2-http-"));
  const provider = new SimProvider(dir);
  try {
    await exercise(provider, restart);
  } finally {
    provider.close();
    rmSync(dir, { recursive: true });
  }
});
await stop();
