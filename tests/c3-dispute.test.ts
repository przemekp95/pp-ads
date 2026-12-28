import test from "node:test";
import assert from "node:assert/strict";
import { companyFixture } from "../apps/api/c1/company.js";
import { Quotes } from "../apps/api/c1/quotes.js";
import { EvidenceClaims as Claims } from "../apps/api/c1/dispute.js";
import { amounts, type Settlement } from "../apps/api/c1/settlement.js";
import { openDispute } from "../apps/api/c1/dispute.js";

import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
function setup(dir?: string) {
  const a = companyFixture();
  let now = 1000;
  const q = new Quotes(a.directory, () => now, 2300);
  const quote = q.quote(a.campaign, {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
    net: 10000,
  });
  const order = q.accept(a.finance, {
    quoteId: quote.id,
    version: quote.version,
    key: "buy",
  });
  const payment = {
    tenant: a.tenant,
    orderId: order.id,
    transactionId: "transaction",
    amount: quote.gross,
    status: "paid",
    provider: "sim",
    account: "pp",
    mode: "sandbox",
    currency: "PLN",
  } as const;
  const options = dir ? { dir, key: randomBytes(32) } : undefined;
  const create = () => new Claims(a.directory, payment, () => now, options);
  let claims = create();
  const funding = {
    tenant: a.tenant,
    orderId: order.id,
    transactionId: payment.transactionId,
    net: quote.net,
    tax: quote.tax,
    cpm: quote.cpm,
    taxBps: quote.taxBps,
  };
  const rows: Awaited<ReturnType<Settlement["history"]>> = [
    {
      ...funding,
      ...amounts(quote, 0, 0, false),
      step: 1,
      kind: "open",
      occurrence: null,
      eventId: null,
    },
    {
      ...funding,
      ...amounts(quote, 1, 0, false),
      step: 2,
      kind: "reserve",
      occurrence: "spot1",
      eventId: null,
    },
    {
      ...funding,
      ...amounts(quote, 0, 1, false),
      step: 3,
      kind: "charge",
      occurrence: "spot1",
      eventId: "frame1",
    },
  ];
  const ledger = { history: async () => structuredClone(rows) };
  const request = {
    id: "case1",
    deadline: 1100,
    amount: quote.gross,
    deliveryIds: ["frame1"],
  };
  const open = () => openDispute(claims, q, ledger, a.finance, request);
  const read = () => claims.snapshot(a.finance);
  return {
    a,
    get claims() {
      return claims;
    },
    restart() {
      claims.close();
      claims = create();
    },
    rows,
    open,
    read,
    order,
    request,
    expire: () => (now = 1100),
  };
}
for (const outcome of ["won", "lost"] as const)
  test(
    "bound evidence, deadline, refund exclusion and replay " + outcome,
    async () => {
      const { a, claims, open, read, order, expire } = setup();
      const file = await open();
      assert.deepEqual(file.order, order);
      assert.equal(file.deliveries[0].step, 3);
      assert.equal(file.dispute.acceptanceId, order.id);
      assert.equal(read().available, 0);
      assert.equal(claims.canServe(), false);
      claims.registerCorrection(
        {
          id: "doc",
          tenant: a.tenant,
          orderId: order.id,
          net: 100,
          tax: 23,
          gross: 123,
        },
        123,
      );
      assert.throws(() =>
        claims.refund(a.finance, {
          id: "refund",
          correctionId: "doc",
          net: 100,
          tax: 23,
          gross: 123,
        }),
      );
      expire();
      assert.deepEqual(read().alerts, [
        { kind: "deadline", id: "case1", owner: "finance" },
      ]);
      assert.deepEqual(await open(), file);
      claims.resolve(a.operator, "case1", outcome, 7);
      const settled = read();
      assert.equal((await open()).dispute.status, outcome);
      claims.resolve(a.operator, "case1", outcome, 7);
      assert.throws(() => claims.resolve(a.operator, "case1", outcome, 8));
      assert.throws(() =>
        claims.resolve(
          a.operator,
          "case1",
          outcome === "won" ? "lost" : "won",
          7,
        ),
      );
      assert.deepEqual(read(), settled);
      assert.equal(settled.available, outcome === "won" ? 12300 : 0);
      assert.equal(settled.blocked, 0);
      assert.equal(settled.paused, outcome === "lost");
      assert.deepEqual(
        settled.entries.map((e) => [e.id, e.kind, e.amount]),
        [
          ["case1", outcome, 12300],
          ["case1", "fee", 7],
        ],
      );
    },
  );
test("unmatched evidence never freezes funds", async () => {
  for (const patch of [
    { tenant: "other" },
    { orderId: "other" },
    { transactionId: "other" },
    { cpm: 1 },
    { taxBps: 0 },
    { net: 1 },
    { tax: 0 },
    { kind: "release" as const },
    { occurrence: null },
    { eventId: "other" },
  ]) {
    const { rows, open, read } = setup();
    Object.assign(rows[2], patch);
    await assert.rejects(open);
    assert.equal(read().blocked, 0);
  }
  const { request, open, read } = setup();
  Object.assign(request, { acceptanceId: "other" });
  await assert.rejects(open);
  assert.equal(read().blocked, 0);
});
test("direct unverified dispute blocked", () => {
  const { a, claims, request, order, read } = setup();
  assert.throws(
    () => claims.dispute(a.finance, { ...request, acceptanceId: order.id }),
    /evidence/,
  );
  assert.equal(read().blocked, 0);
});
test("revoked during history read", async () => {
  const { a, open, claims } = setup();
  const pending = open();
  a.directory.remove(a.owner, "finance");
  await assert.rejects(pending);
  assert.equal(claims.snapshot(a.owner).blocked, 0);
});
for (const outcome of ["won", "lost"] as const)
  test("SQLite case survives reopen before and after " + outcome, async () => {
    const dir = mkdtempSync(join(tmpdir(), "c3-case-"));
    const f = setup(dir);
    try {
      const file = await f.open();
      f.restart();
      assert.deepEqual(await f.open(), file);
      assert.equal(f.read().blocked, 12300);
      f.claims.resolve(f.a.operator, "case1", outcome, 7);
      const settled = f.read();
      f.restart();
      assert.equal((await f.open()).dispute.status, outcome);
      f.claims.resolve(f.a.operator, "case1", outcome, 7);
      assert.deepEqual(f.read(), settled);
      assert.equal(settled.entries.length, 2);
    } finally {
      f.claims.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
