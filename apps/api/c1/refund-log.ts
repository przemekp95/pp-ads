import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Payment } from "./payment-types.js";

// Local only. The trusted test harness distributes one random capability to
// workers sharing a private directory. Neither the file nor the key is public.
export type RefundOptions = { dir: string; key: Buffer };
export class RefundLog {
  readonly #db: DatabaseSync;
  readonly #id: string;
  constructor({ dir, key }: RefundOptions, payment: Payment) {
    if (!Buffer.isBuffer(key) || key.length !== 32)
      throw Error("Claim refused");
    this.#id = payment.orderId;
    this.#db = new DatabaseSync(join(dir, "refunds.sqlite"));
    try {
      this.#db.exec(`
   PRAGMA busy_timeout=5000;
   PRAGMA synchronous=FULL;
   BEGIN IMMEDIATE;
   CREATE TABLE IF NOT EXISTS authority(id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL) STRICT;
   CREATE TABLE IF NOT EXISTS payment(order_id TEXT PRIMARY KEY,tx TEXT UNIQUE NOT NULL,tenant TEXT NOT NULL,amount INTEGER NOT NULL) STRICT;
   CREATE TABLE IF NOT EXISTS claim_log(
    seq INTEGER PRIMARY KEY,order_id TEXT NOT NULL REFERENCES payment(order_id),payload TEXT NOT NULL
   ) STRICT;
   CREATE INDEX IF NOT EXISTS claim_order ON claim_log(order_id,seq);
   CREATE TRIGGER IF NOT EXISTS keep_entry BEFORE DELETE ON claim_log BEGIN SELECT RAISE(ABORT,'immutable'); END;
   CREATE TRIGGER IF NOT EXISTS seal_entry BEFORE UPDATE ON claim_log BEGIN SELECT RAISE(ABORT,'immutable'); END;`);
      const digest = createHash("sha256").update(key).digest("hex");
      this.#db
        .prepare("INSERT OR IGNORE INTO authority VALUES(1,?)")
        .run(digest);
      if (
        this.#db.prepare("SELECT digest FROM authority WHERE id=1").get()
          ?.digest !== digest
      )
        throw Error("Claim refused");
      const fields = [
        this.#id,
        payment.transactionId,
        payment.tenant,
        payment.amount,
      ];
      this.#db
        .prepare("INSERT OR IGNORE INTO payment VALUES(?,?,?,?)")
        .run(...fields);
      if (
        !this.#db
          .prepare(
            "SELECT 1 FROM payment WHERE order_id=? AND tx=? AND tenant=? AND amount=?",
          )
          .get(...fields)
      )
        throw Error("Claim refused");
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }
  close() {
    if (this.#db.isOpen) this.#db.close();
  }
  run<T>(work: (prior?: string) => { value: T; payload?: string }) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.#db
        .prepare(
          "SELECT payload FROM claim_log WHERE order_id=? ORDER BY seq DESC LIMIT 1",
        )
        .get(this.#id);
      const prior = row ? String(row.payload) : undefined;
      const { value, payload } = work(prior);
      if (payload !== undefined && payload !== prior)
        this.#db
          .prepare("INSERT INTO claim_log(order_id,payload) VALUES(?,?)")
          .run(this.#id, payload);
      this.#db.exec("COMMIT");
      return value;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}
