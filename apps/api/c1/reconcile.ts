import { createHash } from "node:crypto";
import {
  paymentId,
  type Notice,
  type Payment,
  type PayOrder,
} from "./payment-types.js";

type Balance = { credit: number; excess: number };
type Source = {
  orders(): Promise<readonly PayOrder[]>;
  scan(): Promise<{ complete: boolean; payments: readonly Payment[] }>;
  receive(notice: Notice): Promise<void>;
  settle(notice: Notice, payment: Payment): Promise<void>;
  summary(orderId: string): Promise<Balance>;
};
type Comparison = { orderId: string; expected: Balance; actual: Balance };
type Result = {
  ok: boolean;
  issues: string[];
  checked: number;
  comparisons: Comparison[];
};
type Attempt = Result & { at: number; epoch: number };
type Snapshot = {
  orders: Map<string, PayOrder>;
  payments: Map<string, Payment>;
  expected: Map<string, Balance>;
};
class Inconsistent extends Error {}
function requireMatch(value: unknown, issue: string): asserts value {
  if (!value) throw new Inconsistent(issue);
}
function validate(
  orders: readonly PayOrder[],
  records: readonly Payment[],
): Snapshot {
  const snapshot: Snapshot = {
    orders: new Map(),
    payments: new Map(),
    expected: new Map(),
  };
  for (const order of orders) {
    requireMatch(
      paymentId(order.orderId) &&
        paymentId(order.tenant) &&
        Number.isSafeInteger(order.amount) &&
        order.amount > 0 &&
        !snapshot.orders.has(order.orderId),
      "invalid-order",
    );
    snapshot.orders.set(order.orderId, order);
    snapshot.expected.set(order.orderId, { credit: 0, excess: 0 });
  }
  for (const p of records) {
    const order = snapshot.orders.get(p.orderId);
    requireMatch(
      order &&
        p.tenant === order.tenant &&
        p.amount === order.amount &&
        p.provider === "sim" &&
        p.account === "pp" &&
        p.mode === "sandbox" &&
        p.currency === "PLN" &&
        paymentId(p.transactionId) &&
        ["paid", "pending", "failed"].includes(p.status),
      "unmatched-payment",
    );
    requireMatch(
      !snapshot.payments.has(p.transactionId),
      "duplicate-transaction",
    );
    snapshot.payments.set(p.transactionId, p);
    if (p.status !== "paid") continue;
    const expected = snapshot.expected.get(p.orderId);
    requireMatch(expected, "missing-order");
    if (expected.credit) expected.excess += p.amount;
    else expected.credit = p.amount;
    requireMatch(Number.isSafeInteger(expected.excess), "overflow");
  }
  return snapshot;
}
function equivalent(left: Snapshot, right: Snapshot) {
  if (
    left.orders.size !== right.orders.size ||
    left.payments.size !== right.payments.size
  )
    return false;
  for (const [id, order] of left.orders) {
    const other = right.orders.get(id);
    if (
      !other ||
      order.tenant !== other.tenant ||
      order.amount !== other.amount
    )
      return false;
  }
  for (const [id, p] of left.payments) {
    const other = right.payments.get(id);
    if (!other || p.status !== other.status || p.orderId !== other.orderId)
      return false;
  }
  return true;
}
// Local pilot: one process, authoritative complete scans, durable idempotency
// provided by the injected notice inbox and transaction ledger.
export class Reconciler {
  #open = false;
  #epoch = 0;
  #busy?: Promise<Result>;
  #timer?: ReturnType<typeof setInterval>;
  readonly #attempts: Attempt[] = [];
  constructor(private readonly source: Source) {}
  canCharge() {
    return this.#open;
  }
  history() {
    return structuredClone(this.#attempts);
  }
  rollback() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#open = false;
    this.#epoch++;
  }
  poll(intervalMs: number) {
    requireMatch(
      Number.isSafeInteger(intervalMs) &&
        intervalMs > 0 &&
        intervalMs <= 2147483647,
      "invalid-interval",
    );
    this.rollback();
    const epoch = this.#epoch;
    const tick = () => {
      if (epoch === this.#epoch) void this.reconcile();
    };
    const timer = setInterval(tick, intervalMs);
    this.#timer = timer;
    timer.unref();
    tick();
    return () => {
      if (this.#timer === timer) this.rollback();
    };
  }
  reconcile(): Promise<Result> {
    if (this.#busy) return this.#busy;
    this.#open = false;
    const epoch = this.#epoch;
    this.#busy = Promise.resolve()
      .then(() => this.#attempt(epoch))
      .finally(() => {
        this.#busy = undefined;
      });
    return this.#busy;
  }
  #current(epoch: number) {
    requireMatch(epoch === this.#epoch, "rollback");
  }
  async #snapshot() {
    const orders = structuredClone(await this.source.orders());
    const scan = structuredClone(await this.source.scan());
    requireMatch(
      scan.complete === true &&
        Array.isArray(scan.payments) &&
        Array.isArray(orders),
      "incomplete",
    );
    return validate(orders, scan.payments);
  }
  async #attempt(epoch: number): Promise<Result> {
    const at = Date.now();
    const comparisons: Comparison[] = [];
    const issues: string[] = [];
    try {
      this.#current(epoch);
      const snapshot = await this.#snapshot();
      for (const payment of snapshot.payments.values()) {
        if (payment.status !== "paid") continue;
        this.#current(epoch);
        const notice = {
          transactionId: payment.transactionId,
          eventId:
            "sync_" +
            createHash("sha256").update(payment.transactionId).digest("hex"),
        };
        await this.source.receive({ ...notice });
        this.#current(epoch);
        await this.source.settle(notice, { ...payment });
      }
      for (const [orderId, expected] of snapshot.expected) {
        this.#current(epoch);
        const { credit, excess } = await this.source.summary(orderId);
        requireMatch(
          Number.isSafeInteger(credit) && Number.isSafeInteger(excess),
          "invalid-balance",
        );
        comparisons.push({ orderId, expected, actual: { credit, excess } });
        if (credit !== expected.credit || excess !== expected.excess)
          issues.push("balance-mismatch");
      }
      this.#current(epoch);
      const latest = await this.#snapshot();
      this.#current(epoch);
      requireMatch(equivalent(snapshot, latest), "changed-snapshot");
      // A late credit during the second provider read must block checkout too.
      for (const comparison of comparisons) {
        const { credit, excess } = await this.source.summary(
          comparison.orderId,
        );
        this.#current(epoch);
        if (
          credit !== comparison.actual.credit ||
          excess !== comparison.actual.excess
        ) {
          issues.push("changed-balance");
          if (Number.isSafeInteger(credit) && Number.isSafeInteger(excess))
            comparison.actual = { credit, excess };
        }
      }
    } catch (error) {
      issues.push(
        error instanceof Inconsistent ? error.message : "source-unavailable",
      );
    }
    const result = {
      ok: issues.length === 0,
      issues,
      checked: comparisons.length,
      comparisons,
    };
    this.#attempts.push({ at, epoch, ...structuredClone(result) });
    this.#open = result.ok;
    return result;
  }
}
