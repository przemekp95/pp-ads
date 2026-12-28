import { realpathSync } from "node:fs";
import { RefundLog, type RefundOptions } from "./refund-log.js";
import type { Quotes } from "./quotes.js";
import { isDeepStrictEqual } from "node:util";
import type { CompanyDirectory, Session, Action } from "./company.js";
import { paymentId, type Payment } from "./payment-types.js";

type Amounts = { net: number; tax: number; gross: number };
type Correction = Amounts & { id: string; tenant: string; orderId: string };
type Request = Amounts & { id: string; correctionId: string };
type Complaint = {
  id: string;
  amount: number;
  deadline: number;
  acceptanceId: string;
  deliveryIds: string[];
};
type Refund = Request & {
  transactionId: string;
  requestedBy: string;
  requestedAt: number;
  approvedBy?: string;
  approvedAt?: number;
  status: "requested" | "pending" | "succeeded" | "failed";
  confirmedBy?: string;
  confirmedAt?: number;
};
type Dispute = Complaint & {
  orderId: string;
  openedBy: string;
  openedAt: number;
  status: "open" | "won" | "lost";
  fee?: number;
  resolvedBy?: string;
  resolvedAt?: number;
};
type Entry = {
  id: string;
  kind: "refund" | "won" | "lost" | "fee";
  amount: number;
  debit: string;
  credit: string;
  at: number;
};
function requireClaim(condition: unknown): asserts condition {
  if (!condition) throw Error("Claim refused");
}
const money = (value: number) => Number.isSafeInteger(value) && value >= 0;
const reference = (id: string) =>
  typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/.test(id);
function exact(value: object, keys: string[]) {
  return (
    value &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function matches(a: Amounts, b: Amounts) {
  return a.gross === b.gross && a.net === b.net && a.tax === b.tax;
}

// Trusted local fixture, one aggregate per settled order and transaction.
// Changes below are synchronous. Nothing is sent to a payment network.
const registered = new WeakMap<CompanyDirectory, Map<string, string | null>>();
class Aggregate {
  readonly #paid: Payment;
  #corrections = new Map<string, Correction>();
  #used = new Set<string>();
  #refunds = new Map<string, Refund>();
  #disputes = new Map<string, Dispute>();
  #entries: Entry[] = [];
  #limit?: number;
  #registered = 0;
  #blocked = 0;
  #refunded = 0;
  #lost = 0;
  #fees = 0;
  #open = false;
  constructor(
    private readonly directory: CompanyDirectory,
    payment: Payment,
    private readonly now: () => number = Date.now,
  ) {
    const p = structuredClone(payment);
    requireClaim(
      p.status === "paid" &&
        p.account === "pp" &&
        p.provider === "sim" &&
        p.mode === "sandbox" &&
        p.currency === "PLN" &&
        money(p.amount) &&
        p.amount > 0 &&
        paymentId(p.orderId) &&
        paymentId(p.transactionId) &&
        paymentId(p.tenant),
    );
    this.#paid = p;
  }
  restore(payload: string) {
    const data = JSON.parse(payload);
    this.#corrections = new Map(data.corrections);
    this.#used = new Set(data.used);
    this.#refunds = new Map(data.refunds);
    this.#disputes = new Map(data.disputes);
    this.#entries = data.entries;
    this.#limit = data.limit;
    this.#registered = data.registered;
    this.#blocked = data.blocked;
    this.#refunded = data.refunded;
    this.#lost = data.lost;
    this.#fees = data.fees;
    this.#open = data.open;
  }
  dump() {
    return JSON.stringify({
      corrections: [...this.#corrections],
      used: [...this.#used],
      refunds: [...this.#refunds],
      disputes: [...this.#disputes],
      entries: this.#entries,
      limit: this.#limit,
      registered: this.#registered,
      blocked: this.#blocked,
      refunded: this.#refunded,
      lost: this.#lost,
      fees: this.#fees,
      open: this.#open,
    });
  }
  #actor(session: Session, action: Action) {
    const actor = this.directory.authorize(session, action);
    requireClaim(actor.tenant === this.#paid.tenant);
    return actor.user;
  }
  #time() {
    const at = this.now();
    requireClaim(money(at));
    return at;
  }
  get #available() {
    return this.#paid.amount - this.#blocked - this.#lost - this.#refunded;
  }
  guard(quotes: Pick<Quotes, "consume">): Pick<Quotes, "consume"> {
    return {
      consume: (tenant, orderId, scope, requestId) =>
        tenant === this.#paid.tenant &&
        orderId === this.#paid.orderId &&
        this.canServe() &&
        quotes.consume(tenant, orderId, scope, requestId),
    };
  }
  canServe() {
    return (
      this.#available === this.#paid.amount &&
      this.directory.ready(this.#paid.tenant)
    );
  }
  // Internal handoff from approved documents and final settlement only.
  registerCorrection(input: Correction, undeliveredGross: number) {
    const row = structuredClone(input);
    requireClaim(
      exact(row, ["id", "tenant", "orderId", "net", "tax", "gross"]) &&
        reference(row.id) &&
        row.tenant === this.#paid.tenant &&
        row.orderId === this.#paid.orderId,
    );
    requireClaim(
      money(row.net) &&
        money(row.tax) &&
        money(row.gross) &&
        row.gross > 0 &&
        row.net + row.tax === row.gross,
    );
    requireClaim(
      money(undeliveredGross) &&
        undeliveredGross <= this.#paid.amount &&
        (this.#limit === undefined || this.#limit === undeliveredGross),
    );
    const prior = this.#corrections.get(row.id);
    if (prior) {
      requireClaim(matches(prior, row));
      return;
    }
    requireClaim(row.gross <= undeliveredGross - this.#registered);
    this.#limit = undeliveredGross;
    this.#registered += row.gross;
    this.#corrections.set(row.id, row);
  }
  refund(session: Session, input: Request) {
    const user = this.#actor(session, "finance");
    const request = structuredClone(input);
    requireClaim(
      exact(request, ["id", "correctionId", "net", "tax", "gross"]) &&
        reference(request.id),
    );
    const { id, correctionId, gross } = request;
    const correction = this.#corrections.get(correctionId);
    requireClaim(correction && matches(correction, request));
    const prior = this.#refunds.get(id);
    if (prior) {
      requireClaim(
        prior.requestedBy === user && prior.correctionId === correctionId,
      );
      return;
    }
    requireClaim(
      !this.#disputes.has(id) &&
        !this.#open &&
        !this.#used.has(correctionId) &&
        gross <= this.#available,
    );
    this.#refunds.set(id, {
      ...request,
      transactionId: this.#paid.transactionId,
      requestedBy: user,
      requestedAt: this.#time(),
      status: "requested",
    });
    this.#blocked += gross;
    this.#used.add(correctionId);
  }
  approve(session: Session, id: string) {
    const user = this.#actor(session, "refund");
    const row = this.#refunds.get(id);
    requireClaim(row && row.requestedBy !== user);
    if (row.approvedBy) {
      requireClaim(row.approvedBy === user);
      return;
    }
    this.#refunds.set(id, {
      ...row,
      approvedBy: user,
      approvedAt: this.#time(),
      status: "pending",
    });
  }
  confirm(session: Session, id: string, status: "succeeded" | "failed") {
    const user = this.#actor(session, "operator");
    const row = this.#refunds.get(id);
    requireClaim(row && (status === "succeeded" || status === "failed"));
    if (row.status === status) return;
    requireClaim(row.status === "pending");
    const at = this.#time();
    this.#refunds.set(id, {
      ...row,
      status,
      confirmedBy: user,
      confirmedAt: at,
    });
    // Failed requests stay quarantined for finance. No automatic release.
    if (status === "failed") return;
    this.#blocked -= row.gross;
    this.#refunded += row.gross;
    this.#entries.push({
      id,
      at,
      kind: "refund",
      amount: row.gross,
      debit: "refund-payable",
      credit: "provider",
    });
  }
  dispute(session: Session, input: Complaint) {
    const user = this.#actor(session, "finance");
    const complaint = structuredClone(input);
    requireClaim(
      exact(complaint, [
        "id",
        "amount",
        "deadline",
        "acceptanceId",
        "deliveryIds",
      ]),
    );
    const { id, amount, deadline, acceptanceId, deliveryIds } = complaint;
    requireClaim(
      reference(id) &&
        reference(acceptanceId) &&
        money(amount) &&
        amount > 0 &&
        money(deadline),
    );
    requireClaim(
      Array.isArray(deliveryIds) &&
        deliveryIds.length > 0 &&
        deliveryIds.length <= 10000 &&
        new Set(deliveryIds).size === deliveryIds.length &&
        Array.from(deliveryIds).every(reference),
    );
    const prior = this.#disputes.get(id);
    if (prior) {
      requireClaim(
        prior.openedBy === user &&
          prior.amount === amount &&
          prior.deadline === deadline &&
          prior.acceptanceId === acceptanceId &&
          isDeepStrictEqual(prior.deliveryIds, deliveryIds),
      );
      return;
    }
    const at = this.#time();
    requireClaim(
      !this.#refunds.has(id) &&
        deadline > at &&
        !this.#blocked &&
        amount <= this.#available,
    );
    this.#disputes.set(id, {
      ...complaint,
      orderId: this.#paid.orderId,
      status: "open",
      openedBy: user,
      openedAt: at,
    });
    this.#blocked += amount;
    this.#open = true;
  }
  resolve(session: Session, id: string, status: "won" | "lost", fee: number) {
    const user = this.#actor(session, "operator");
    const row = this.#disputes.get(id);
    requireClaim(row && (status === "won" || status === "lost") && money(fee));
    if (row.status !== "open") {
      requireClaim(row.status === status && row.fee === fee);
      return;
    }
    requireClaim(money(this.#fees + fee));
    const at = this.#time();
    this.#disputes.set(id, {
      ...row,
      status,
      fee,
      resolvedBy: user,
      resolvedAt: at,
    });
    this.#blocked -= row.amount;
    this.#open = false;
    this.#fees += fee;
    if (status === "lost") this.#lost += row.amount;
    this.#entries.push(
      {
        id,
        at,
        kind: status,
        amount: row.amount,
        debit: status === "won" ? "provider" : "dispute-loss",
        credit: "held",
      },
      {
        id,
        at,
        kind: "fee",
        amount: fee,
        debit: "dispute-fee",
        credit: "provider",
      },
    );
  }
  snapshot(session: Session) {
    this.#actor(session, "finance");
    const now = this.#time();
    const refunds = [...this.#refunds.values()],
      disputes = [...this.#disputes.values()];
    const alerts = [
      ...refunds
        .filter((r) => r.status === "failed")
        .map((r) => ({ kind: "refund-failed", id: r.id, owner: "finance" })),
      ...disputes
        .filter((d) => d.status === "open" && now >= d.deadline)
        .map((d) => ({ kind: "deadline", id: d.id, owner: "finance" })),
    ];
    return structuredClone({
      tenant: this.#paid.tenant,
      orderId: this.#paid.orderId,
      transactionId: this.#paid.transactionId,
      paid: this.#paid.amount,
      available: this.#available,
      blocked: this.#blocked,
      refunded: this.#refunded,
      lost: this.#lost,
      fees: this.#fees,
      paused: !this.canServe(),
      corrections: [...this.#corrections.values()],
      refunds,
      disputes,
      entries: this.#entries,
      alerts,
    });
  }
}

// Optional write-through journal. The memory-only path remains the default.
export class Claims {
  readonly #log?: RefundLog;
  readonly #memory: Aggregate;
  readonly #paid: Payment;
  constructor(
    private readonly directory: CompanyDirectory,
    payment: Payment,
    private readonly now: () => number = Date.now,
    options?: RefundOptions,
  ) {
    const p = structuredClone(payment);
    this.#paid = p;
    this.#memory = new Aggregate(directory, p, now);
    const ids = registered.get(directory) ?? new Map<string, string | null>();
    const path = options ? realpathSync(options.dir) : null;
    const order = `order:${p.orderId}`,
      tx = `transaction:${p.transactionId}`;
    requireClaim(
      (!ids.has(order) && !ids.has(tx)) ||
        (path !== null && ids.get(order) === path && ids.get(tx) === path),
    );
    if (options) this.#log = new RefundLog(options, p);
    ids.set(order, path);
    ids.set(tx, path);
    registered.set(directory, ids);
  }
  close() {
    this.#log?.close();
  }
  #run<T>(work: (a: Aggregate) => T, write = true): T {
    if (!this.#log) return work(this.#memory);
    return this.#log.run((prior) => {
      const aggregate = new Aggregate(this.directory, this.#paid, this.now);
      if (prior !== undefined) aggregate.restore(prior);
      const value = work(aggregate);
      return { value, payload: write ? aggregate.dump() : undefined };
    });
  }
  guard(quotes: Pick<Quotes, "consume">): Pick<Quotes, "consume"> {
    return {
      consume: (...args) =>
        this.#run((a) => a.guard(quotes).consume(...args), false),
    };
  }
  canServe() {
    return this.#run((a) => a.canServe(), false);
  }
  registerCorrection(input: Correction, undeliveredGross: number) {
    this.#run((a) => a.registerCorrection(input, undeliveredGross));
  }
  refund(session: Session, input: Request) {
    this.#run((a) => a.refund(session, input));
  }
  approve(session: Session, id: string) {
    this.#run((a) => a.approve(session, id));
  }
  confirm(session: Session, id: string, status: "succeeded" | "failed") {
    this.#run((a) => a.confirm(session, id, status));
  }
  dispute(session: Session, input: Complaint) {
    this.#run((a) => a.dispute(session, input));
  }
  resolve(session: Session, id: string, status: "won" | "lost", fee: number) {
    this.#run((a) => a.resolve(session, id, status, fee));
  }
  snapshot(session: Session) {
    return this.#run((a) => a.snapshot(session), false);
  }
}
