import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { companyFixture } from "../apps/api/c1/company.js";
import { Claims } from "../apps/api/c1/claims.js";
import type { Payment } from "../apps/api/c1/payment-types.js";
const payment: Payment = {
  tenant: "alpha",
  transactionId: "tx1",
  orderId: "order1",
  currency: "PLN",
  amount: 12300,
  provider: "sim",
  account: "pp",
  mode: "sandbox",
  status: "paid",
};
const amounts = { net: 10000, tax: 2300, gross: 12300 };
const correction = {
  ...amounts,
  id: "credit",
  tenant: "alpha",
  orderId: "order1",
};
const req = { ...amounts, correctionId: correction.id, id: "refund1" };
const complaint = {
  id: "case1",
  amount: 12300,
  deadline: 500,
  acceptanceId: "offer1",
  deliveryIds: ["slot1"],
};

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "refund-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { dir, key: randomBytes(32) };
  let now = 100;
  function open() {
    const a = companyFixture();
    const c = new Claims(a.directory, payment, () => now, options);
    t.after(() => c.close());
    return { a, c, snapshot: () => c.snapshot(a.finance) };
  }
  const source = open();
  source.c.registerCorrection(correction, 12300);
  return { ...source, open, options, advance: () => (now = 501) };
}

test(
  "two processes compete for one correction, lost confirmation replays once after restart",
  { timeout: 20000 },
  async (t) => {
    const { c, open, options, snapshot } = setup(t);
    function start() {
      const w = fork(new URL("./c3-refund-worker.mjs", import.meta.url), [], {
        execArgv: ["--import", "tsx"],
        serialization: "advanced",
      });
      t.after(() => {
        if (w.exitCode === null && w.signalCode === null) w.kill();
      });
      return { w, exit: once(w, "exit") };
    }
    const workers = ["r1", "r2"].map((id) => {
      const { w, exit } = start();
      const ready = once(w, "message");
      w.send({ payment, options, request: { ...req, id } });
      return { w, ready, exit };
    });
    try {
      await Promise.all(
        workers.map(async ({ ready, exit }) =>
          assert.equal((await Promise.race([ready, exit]))[0], "ready"),
        ),
      );
    } catch (error) {
      for (const { w } of workers) w.kill();
      throw error;
    }
    for (const { w } of workers) w.send("start");
    const exits = await Promise.all(
      workers.map(async ({ exit }) => (await exit)[0]),
    );
    assert.deepEqual(exits.sort(), [0, 2]);
    assert.equal(c.canServe(), false);
    const first = snapshot();
    assert.equal(first.blocked, 12300);
    assert.equal(first.available, 0);
    assert.equal(first.refunds.length, 1);
    const id = first.refunds[0].id;
    c.close();
    const second = open();
    second.c.refund(second.a.finance, { ...req, id });
    second.c.approve(second.a.refund, id);
    second.c.close();
    const third = start();
    third.w.send({ payment, options, confirmId: id });
    assert.equal((await third.exit)[0], 0);
    const last = open();
    assert.equal(last.snapshot().refunded, 12300);
    last.c.confirm(last.a.operator, id, "succeeded");
    assert.throws(() => last.c.confirm(last.a.operator, id, "failed"));
    assert.equal(last.snapshot().refunded, 12300);
    assert.deepEqual(
      last.snapshot().entries.map((e) => e.kind),
      ["refund"],
    );
    assert.equal(last.snapshot().available, 0);
  },
);
for (const result of ["won", "lost"] as const)
  test(`dispute restart preserves deadline, ${result} and fee once`, (t) => {
    const { a, c, open, advance } = setup(t);
    c.dispute(a.finance, complaint);
    c.close();
    advance();
    const second = open();
    assert.equal(second.snapshot().alerts[0].kind, "deadline");
    assert.throws(() => second.c.refund(second.a.finance, req));
    second.c.resolve(second.a.operator, complaint.id, result, 100);
    second.c.close();
    const third = open();
    third.c.resolve(third.a.operator, complaint.id, result, 100);
    assert.throws(() =>
      third.c.resolve(third.a.operator, complaint.id, result, 101),
    );
    assert.deepEqual(
      third.snapshot().entries.map((e) => e.kind),
      [result, "fee"],
    );
    assert.equal(third.snapshot().fees, 100);
    assert.equal(third.c.canServe(), result === "won");
  });
test("failed refund stays quarantined across restart and access is checked again", (t) => {
  const { a, c, open, options } = setup(t);
  c.refund(a.finance, req);
  c.approve(a.refund, req.id);
  c.confirm(a.operator, req.id, "failed");
  c.close();
  const next = open();
  assert.equal(next.snapshot().alerts[0].kind, "refund-failed");
  assert.equal(next.snapshot().blocked, 12300);
  assert.throws(() => next.c.snapshot(a.finance));
  const other = companyFixture("beta", next.a.directory);
  assert.throws(() => next.c.snapshot(other.finance));
  next.a.directory.remove(next.a.owner, "finance");
  assert.throws(next.snapshot);
  const fresh = () => companyFixture().directory;
  assert.throws(
    () =>
      new Claims(fresh(), payment, Date.now, {
        ...options,
        key: randomBytes(32),
      }),
  );
  for (const patch of [
    { tenant: "beta" },
    { transactionId: "other" },
    { orderId: "other" },
    { amount: 100 },
  ]) {
    assert.throws(
      () => new Claims(fresh(), { ...payment, ...patch }, Date.now, options),
    );
  }
});
test("failed commit cannot leak an in-memory hold or release", (t) => {
  const { options, a, c, snapshot } = setup(t);
  const db = new DatabaseSync(join(options.dir, "refunds.sqlite"));
  t.after(() => db.close());
  db.exec(
    "CREATE TRIGGER stop_refund BEFORE INSERT ON claim_log BEGIN SELECT RAISE(ABORT,'offline'); END",
  );
  assert.throws(() => c.refund(a.finance, req), /offline/);
  assert.equal(snapshot().blocked, 0);
  db.exec("DROP TRIGGER stop_refund");
  c.refund(a.finance, req);
  assert.equal(snapshot().blocked, 12300);
  c.approve(a.refund, req.id);
  db.exec(
    "CREATE TRIGGER stop_refund BEFORE INSERT ON claim_log BEGIN SELECT RAISE(ABORT,'offline'); END",
  );
  assert.throws(() => c.confirm(a.operator, req.id, "succeeded"), /offline/);
  assert.equal(snapshot().blocked, 12300);
  assert.equal(snapshot().entries.length, 0);
  db.exec("DROP TRIGGER stop_refund");
  c.confirm(a.operator, req.id, "succeeded");
  assert.equal(snapshot().refunded, 12300);
  assert.throws(() => db.exec("DELETE FROM claim_log"), /immutable/);
  assert.throws(
    () => db.exec("UPDATE claim_log SET payload='{}'"),
    /immutable/,
  );
});
test("two order handles from the same directory see a dispute immediately, without memory fallback", (t) => {
  const { a, c, options } = setup(t);
  const peer = new Claims(a.directory, payment, () => 100, options);
  t.after(() => peer.close());
  c.dispute(a.finance, complaint);
  assert.equal(peer.canServe(), false);
  assert.throws(() => peer.refund(a.finance, req));
  assert.throws(() => new Claims(a.directory, payment));
  peer.resolve(a.operator, complaint.id, "lost", 1);
  assert.equal(c.snapshot(a.finance).lost, 12300);
});
