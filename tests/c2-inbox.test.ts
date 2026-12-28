import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { PaymentInbox, signedNotice } from "../apps/api/c1/payment-inbox.js";
import type {
  Notice,
  Payment,
  PayOrder,
} from "../apps/api/c1/payment-types.js";

const key = randomBytes(32);
const now = 1800000000000;
const notice: Notice = { eventId: "event-1", transactionId: "txn-1" };
const order: PayOrder = { orderId: "order-1", tenant: "alpha", amount: 12300 };
const paid: Payment = {
  ...order,
  provider: "sim",
  mode: "sandbox",
  account: "pp",
  transactionId: notice.transactionId,
  currency: "PLN",
  status: "paid",
};
function fixture(
  overrides: Partial<ConstructorParameters<typeof PaymentInbox>[0]> = {},
) {
  const receipts: Notice[] = [],
    entries: Payment[] = [];
  const inbox = new PaymentInbox({
    secret: key,
    now: () => now,
    receive: async (n) => {
      receipts.push(n);
    },
    lookup: async () => paid,
    order: async () => order,
    reject: async () => {},
    settle: async (_, p) => {
      entries.push(p);
    },
    ...overrides,
  });
  return { inbox, receipts, entries };
}
// Independent wire fixture. A correctly authenticated but unsupported notice
// must not get to storage.
function mac(raw: Buffer, t = now) {
  return `t=${t},v1=${createHmac("sha256", key)
    .update(String(t) + ".")
    .update(raw)
    .digest("hex")}`;
}
test("authenticate exact raw bytes and timestamp before accepting a minimal notice", async () => {
  const { inbox, receipts, entries } = fixture();
  const { raw, signature } = signedNotice(notice, key, now);
  assert.equal(signature, mac(raw));
  for (const sig of [
    "",
    signature + ",v1=0",
    signature + "\n",
    signature.toUpperCase(),
    mac(raw, now + 300001),
    mac(raw, now - 300001),
    signature.replace(String(now), String(now + 1)),
  ])
    await assert.rejects(inbox.accept(raw, sig));
  await assert.rejects(
    inbox.accept(Buffer.concat([raw, Buffer.from(" ")]), signature),
  );
  await assert.rejects(
    fixture({ secret: randomBytes(32) }).inbox.accept(raw, signature),
  );
  assert.throws(() => fixture({ secret: Buffer.alloc(31) }));
  await assert.rejects(
    fixture({ now: () => Number.NaN }).inbox.accept(raw, signature),
  );
  assert.deepEqual(receipts, []);
  for (const time of [now - 300000, now + 300000]) {
    const n = await inbox.accept(raw, mac(raw, time));
    assert.deepEqual(n, notice);
    assert.ok(Object.isFrozen(n));
  }
  assert.deepEqual(receipts, [notice, notice]);
  assert.deepEqual(entries, []);
});
test("reject signed wrong account, mode, provider, extra fields, duplicate keys and malformed input", async () => {
  const { inbox, receipts } = fixture();
  const body = { provider: "sim", mode: "sandbox", account: "pp", ...notice };
  for (const text of [
    "{",
    "null",
    "[]",
    " ".repeat(4097),
    JSON.stringify(body).replace("{", '{"account":"other",'),
    ...[
      { account: "other" },
      { mode: "live" },
      { provider: "other" },
      { status: "paid" },
      { tenant: "alpha" },
      { eventId: "" },
      { eventId: "x".repeat(129) },
      { transactionId: "../bad" },
      { transactionId: 2 },
    ].map((p) => JSON.stringify({ ...body, ...p })),
  ]) {
    const raw = Buffer.from(text);
    await assert.rejects(inbox.accept(raw, mac(raw)));
  }
  assert.deepEqual(receipts, []);
});
test("acknowledgment waits for durable receive and failures propagate without settlement", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { inbox, entries } = fixture({ receive: () => gate });
  const { raw, signature } = signedNotice(notice, key, now);
  let ack = false;
  const pending = inbox.accept(raw, signature).then(() => {
    ack = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ack, false);
  release();
  await pending;
  assert.equal(ack, true);
  assert.deepEqual(entries, []);
  const failing = fixture({
    receive: async () => {
      throw Error("commit failed");
    },
  });
  await assert.rejects(failing.inbox.accept(raw, signature), /commit failed/);
  assert.deepEqual(failing.entries, []);
});
test("worker compares provider identity, status, currency, integer amount and order ownership", async () => {
  for (const patch of [
    { transactionId: "other" },
    { provider: "other" },
    { account: "other" },
    { mode: "live" },
    { orderId: "other" },
    { tenant: "beta" },
    { currency: "USD" },
    { amount: 12301 },
    { amount: 0 },
    { amount: -1 },
    { amount: 0.1 },
    { amount: Number.MAX_SAFE_INTEGER + 1 },
    { status: "authorized" as Payment["status"] },
  ]) {
    const { inbox, entries } = fixture({
      lookup: async () => ({ ...paid, ...patch }),
    });
    await assert.rejects(inbox.process(notice));
    assert.deepEqual(entries, []);
  }
  for (const status of ["pending", "failed", "paid"] as const) {
    const { inbox, entries } = fixture({
      lookup: async (id) => {
        assert.equal(id, notice.transactionId);
        return { ...paid, status };
      },
    });
    assert.equal(
      await inbox.process(notice),
      status === "paid" ? "settled" : status,
    );
    assert.deepEqual(entries, status === "paid" ? [paid] : []);
  }
});
test("a worker takes immutable snapshots across callbacks and reports failed settlement", async () => {
  const source = { ...notice },
    reply = { ...paid };
  const { inbox } = fixture({
    lookup: async () => {
      source.eventId = "changed";
      return reply;
    },
    order: async (id) => {
      assert.equal(id, order.orderId);
      reply.amount = 0;
      return order;
    },
    settle: async (n, p) => {
      assert.deepEqual(n, notice);
      assert.deepEqual(p, paid);
      assert.ok(Object.isFrozen(n) && Object.isFrozen(p));
      throw Error("rollback");
    },
  });
  await assert.rejects(inbox.process(source), /rollback/);
});
test("do not forward unrelated provider fields into settlement", async () => {
  const { inbox, entries } = fixture({
    lookup: async () => ({ ...paid, metadata: "private" }),
  });
  assert.equal(await inbox.process(notice), "settled");
  assert.deepEqual(entries, [paid]);
});
test("100 concurrent retries, lost acknowledgment and a new worker reuse stable event and payment keys", async () => {
  // Simulate the port contract. Oracle transaction guarantees are tested separately.
  const receipts = new Map<string, string>();
  const ledger = new Set<string>();
  let loseAck = true;
  const restart = () =>
    fixture({
      receive: async (n) => {
        const existing = receipts.get(n.eventId);
        if (existing && existing !== n.transactionId) throw Error("conflict");
        receipts.set(n.eventId, n.transactionId);
        if (loseAck) {
          loseAck = false;
          throw Error("ack lost");
        }
      },
      settle: async (n, p) => {
        assert.equal(receipts.get(n.eventId), p.transactionId);
        ledger.add([p.provider, p.account, p.mode, p.transactionId].join("/"));
      },
    }).inbox;
  const { raw, signature } = signedNotice(notice, key, now);
  await assert.rejects(restart().accept(raw, signature), /ack lost/);
  const worker = restart();
  const retries = await Promise.all(
    Array.from({ length: 100 }, () => worker.accept(raw, signature)),
  );
  assert.deepEqual([...receipts], [[notice.eventId, notice.transactionId]]);
  const other = signedNotice({ ...notice, transactionId: "txn-2" }, key, now);
  await assert.rejects(worker.accept(other.raw, other.signature), /conflict/);
  const duplicate = signedNotice({ ...notice, eventId: "event-2" }, key, now);
  retries.unshift(await worker.accept(duplicate.raw, duplicate.signature));
  const resumed = restart();
  await Promise.all(retries.map((n) => resumed.process(n)));
  assert.deepEqual([...ledger], ["sim/pp/sandbox/txn-1"]);
});
test("an older delivery processed last reads current state and a provider outage is retryable", async () => {
  let status: Payment["status"] = "pending";
  let offline = true;
  const { inbox, entries } = fixture({
    lookup: async () => {
      if (offline) throw Error("lookup offline");
      return { ...paid, status };
    },
  });
  const deliver = async (eventId: string) => {
    const { raw, signature } = signedNotice({ ...notice, eventId }, key, now);
    return inbox.accept(raw, signature);
  };
  const older = await deliver("earlier");
  const newer = await deliver("later");
  await assert.rejects(inbox.process(newer), /lookup offline/);
  offline = false;
  assert.equal(await inbox.process(newer), "pending");
  assert.deepEqual(entries, []);
  status = "paid";
  assert.equal(await inbox.process(older), "settled");
  assert.deepEqual(entries, [paid]);
});
test("only verified failed payments close the notice, and failed writes remain retryable", async () => {
  let reply: Payment = { ...paid, status: "pending" };
  const rejections: Notice[] = [];
  const { inbox, entries } = fixture({
    lookup: async () => reply,
    reject: async (n, p) => {
      assert.deepEqual(n, notice);
      assert.deepEqual(p, { ...paid, status: "failed" });
      assert.ok(Object.isFrozen(n) && Object.isFrozen(p));
      rejections.push(n);
      if (rejections.length === 1) throw Error("rejection rollback");
    },
  });
  assert.equal(await inbox.process(notice), "pending");
  reply = { ...paid, status: "failed", tenant: "other" };
  await assert.rejects(inbox.process(notice));
  assert.equal(rejections.length, 0);
  reply = { ...paid, status: "failed" };
  await assert.rejects(inbox.process(notice), /rejection rollback/);
  assert.equal(await inbox.process(notice), "failed");
  assert.deepEqual(rejections, [notice, notice]);
  assert.deepEqual(entries, []);
});
