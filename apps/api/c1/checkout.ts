import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Session } from "./company.js";
import type { Quotes } from "./quotes.js";
import { paymentId, type Payment, type PayOrder } from "./payment-types.js";

function check(value: unknown): asserts value {
  if (!value) throw Error("Checkout refused");
}
const identity = {
  mode: "sandbox",
  account: "pp",
  provider: "sim",
  currency: "PLN",
} as const;
type Adapter = { open(order: PayOrder, key: string): Payment };

// Synthetic provider only. Each session is unique by order and by transaction.
// Retention of the provider retry key is deliberately shorter than the order.
export class SimProvider implements Adapter {
  readonly #db: DatabaseSync;
  #lose = false;
  constructor(
    dir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.#db = new DatabaseSync(join(dir, "sim.sqlite"));
    this.#db.exec(`
 PRAGMA synchronous=FULL;
 PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS sessions(
 orderId TEXT PRIMARY KEY, transactionId TEXT NOT NULL UNIQUE,
 tenant TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
 status TEXT NOT NULL CHECK(status IN ('pending','paid','failed'))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS retries(
 fingerprint TEXT PRIMARY KEY, orderId TEXT NOT NULL REFERENCES sessions(orderId),
 expires INTEGER NOT NULL
 ) STRICT;`);
  }
  close() {
    if (this.#db.isOpen) this.#db.close();
  }
  loseNextReply() {
    this.#lose = true;
  }
  #read(by: "orderId" | "transactionId", id: string): Payment | undefined {
    check(paymentId(id));
    const row = this.#db
      .prepare(
        `SELECT orderId,transactionId,tenant,amount,status FROM sessions WHERE ${by}=?`,
      )
      .get(id);
    return row ? this.#decode(row) : undefined;
  }
  all(): Payment[] {
    return this.#db
      .prepare(
        "SELECT orderId,transactionId,tenant,amount,status FROM sessions ORDER BY orderId",
      )
      .all()
      .map((row) => this.#decode(row));
  }
  #decode(row: Record<string, unknown>): Payment {
    const { orderId, transactionId, tenant, amount, status } = row;
    check(
      paymentId(orderId) &&
        paymentId(transactionId) &&
        paymentId(tenant) &&
        typeof amount === "number" &&
        Number.isSafeInteger(amount) &&
        amount > 0 &&
        (status === "paid" || status === "pending" || status === "failed"),
    );
    return Object.freeze({
      ...identity,
      orderId,
      transactionId,
      tenant,
      amount,
      status,
    });
  }
  lookup(orderId: string) {
    return this.#read("orderId", orderId);
  }
  payment(transactionId: string) {
    const result = this.#read("transactionId", transactionId);
    check(result);
    return result;
  }
  settle(transactionId: string, status: "paid" | "failed") {
    check(
      paymentId(transactionId) && (status === "paid" || status === "failed"),
    );
    this.#db
      .prepare(
        "UPDATE sessions SET status=? WHERE transactionId=? AND status='pending'",
      )
      .run(status, transactionId);
    const result = this.payment(transactionId);
    check(result.status === status);
    return result;
  }
  open({ orderId, tenant, amount }: PayOrder, key: string) {
    check(
      paymentId(orderId) &&
        paymentId(tenant) &&
        paymentId(key) &&
        Number.isSafeInteger(amount) &&
        amount > 0,
    );
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([tenant, key]))
      .digest("hex");
    const now = this.now();
    check(
      Number.isSafeInteger(now) &&
        now >= 0 &&
        Number.isSafeInteger(now + 60000),
    );
    this.#db.exec("BEGIN IMMEDIATE");
    let result: Payment | undefined;
    try {
      const retry = this.#db
        .prepare(
          "SELECT orderId FROM retries WHERE fingerprint=? AND expires>?",
        )
        .get(fingerprint, now);
      check(!retry || retry.orderId === orderId);
      // Check durable merchant reference even when the previous key has expired.
      const prior = this.lookup(orderId);
      if (!prior)
        this.#db
          .prepare("INSERT INTO sessions VALUES(?,?,?,?,'pending')")
          .run(orderId, randomUUID(), tenant, amount);
      result = prior ?? this.lookup(orderId);
      check(
        result &&
          result.amount === amount &&
          result.tenant === tenant &&
          result.status === "pending",
      );
      if (!retry)
        this.#db
          .prepare("INSERT OR REPLACE INTO retries VALUES(?,?,?)")
          .run(fingerprint, orderId, now + 60000);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    if (this.#lose) {
      this.#lose = false;
      throw Error("Simulated provider timeout");
    }
    return result;
  }
}

export class Checkout {
  constructor(
    private readonly quotes: Quotes,
    private readonly provider: Adapter,
    private readonly gate: { canCharge(): boolean },
    private readonly register: (order: PayOrder) => Promise<void>,
  ) {}
  async start(session: Session, input: { orderId: string; key: string }) {
    check(
      input &&
        typeof input === "object" &&
        !Array.isArray(input) &&
        Object.keys(input).length === 2 &&
        Object.hasOwn(input, "orderId") &&
        Object.hasOwn(input, "key"),
    );
    const { orderId, key } = input;
    check(paymentId(orderId) && paymentId(key) && this.gate.canCharge());
    const accepted = this.quotes.payable(session, orderId);
    const order = Object.freeze({
      orderId,
      tenant: accepted.tenant,
      amount: accepted.quote.gross,
    });
    // Ledger registration is idempotent by orderId. No transaction spans both stores.
    await this.register(order);
    check(
      isDeepStrictEqual(this.quotes.payable(session, orderId), accepted) &&
        this.gate.canCharge(),
    );
    const p = this.provider.open(order, key);
    check(
      p.orderId === orderId &&
        p.tenant === order.tenant &&
        p.amount === order.amount &&
        p.status === "pending" &&
        paymentId(p.transactionId) &&
        p.provider === identity.provider &&
        p.account === identity.account &&
        p.mode === identity.mode &&
        p.currency === identity.currency,
    );
    return Object.freeze({
      orderId,
      transactionId: p.transactionId,
      url: `https://sim.invalid/checkout/${p.transactionId}`,
      status: "pending" as const,
    });
  }
  returned(session: Session, orderId: string) {
    this.quotes.order(session, orderId);
    return Object.freeze({ orderId, status: "pending" as const });
  }
}
