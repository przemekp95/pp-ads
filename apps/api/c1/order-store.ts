// Explicit, local-only storage adapter for Quotes. Trusted construction and
// writes only, never expose append or price administration as HTTP inputs.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { CompanyDirectory, Session } from "./company.js";
import {
  authorizedUsage,
  authorizedWrite,
  priceKey,
  type Scope,
  type Order,
} from "./quotes.js";

function ensure(condition: unknown): asserts condition {
  if (!condition) throw Error("Quote refused");
}
// Epoch numbers are local to a single live identity directory.
const incarnations = new WeakMap<CompanyDirectory, string>();
export class OrderStore {
  readonly #db: DatabaseSync;
  constructor(
    private readonly directory: CompanyDirectory,
    dir: string,
  ) {
    this.#db = new DatabaseSync(join(dir, "orders.sqlite"));
    const incarnation = incarnations.get(directory) ?? randomUUID();
    incarnations.set(directory, incarnation);
    try {
      this.#db.exec(`
     PRAGMA synchronous=FULL;
     PRAGMA foreign_keys=ON;
     PRAGMA busy_timeout=2000;
     PRAGMA recursive_triggers=ON;
     BEGIN IMMEDIATE;
     CREATE TABLE IF NOT EXISTS directory_binding(
        id INTEGER PRIMARY KEY CHECK(id=1), incarnation TEXT NOT NULL
     ) STRICT;
     CREATE TABLE IF NOT EXISTS prices(
       scope TEXT PRIMARY KEY, version INTEGER NOT NULL, cpm INTEGER NOT NULL
     ) STRICT;
     CREATE TABLE IF NOT EXISTS accepted_orders(
       id TEXT PRIMARY KEY, tenant TEXT NOT NULL, request_key TEXT NOT NULL,
       quote_id TEXT UNIQUE NOT NULL, payload TEXT NOT NULL,
       UNIQUE(tenant,request_key)
     ) STRICT;
     CREATE TABLE IF NOT EXISTS order_usage(
       order_id TEXT NOT NULL REFERENCES accepted_orders(id), slot INTEGER NOT NULL,
       request_id TEXT NOT NULL, PRIMARY KEY(order_id,slot), UNIQUE(order_id,request_id),
       CHECK((slot=0 AND request_id='') OR (slot>0 AND request_id<>''))
     ) STRICT;
     CREATE TRIGGER IF NOT EXISTS immutable_usage BEFORE UPDATE ON order_usage
       BEGIN SELECT RAISE(ABORT,'immutable usage'); END;
     CREATE TRIGGER IF NOT EXISTS keep_usage BEFORE DELETE ON order_usage
       BEGIN SELECT RAISE(ABORT,'immutable usage'); END;
     CREATE TRIGGER IF NOT EXISTS immutable_order BEFORE UPDATE ON accepted_orders
       BEGIN SELECT RAISE(ABORT,'immutable order'); END;
     CREATE TRIGGER IF NOT EXISTS keep_order BEFORE DELETE ON accepted_orders
       BEGIN SELECT RAISE(ABORT,'immutable order'); END;`);
      this.#db
        .prepare(
          `INSERT INTO directory_binding(id,incarnation)
      SELECT 1,? WHERE NOT EXISTS(SELECT 1 FROM directory_binding)
      AND NOT EXISTS(SELECT 1 FROM accepted_orders) AND NOT EXISTS(SELECT 1 FROM prices)`,
        )
        .run(incarnation);
      ensure(
        this.#db
          .prepare("SELECT incarnation FROM directory_binding WHERE id=1")
          .get()?.incarnation === incarnation,
      );
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }
  boundTo(directory: CompanyDirectory) {
    return directory === this.directory;
  }
  close() {
    if (this.#db.isOpen) this.#db.close();
  }
  rate(scope: string) {
    const row = this.#db
      .prepare("SELECT cpm,version FROM prices WHERE scope=?")
      .get(scope);
    if (row) return { version: Number(row.version), cpm: Number(row.cpm) };
  }
  reprice(session: Session, scope: Scope, cpm: number) {
    const { tenant } = this.directory.authorize(session, "operator");
    ensure(Number.isSafeInteger(cpm) && cpm > 0);
    const row = this.#db
      .prepare(
        `INSERT INTO prices(scope,version,cpm) VALUES(?,2,?)
  ON CONFLICT(scope) DO UPDATE SET version=version+1,cpm=excluded.cpm RETURNING version`,
      )
      .get(priceKey(tenant, scope), cpm);
    ensure(row);
    return Number(row.version);
  }
  append(session: Session, key: string, order: Order) {
    ensure(authorizedWrite(this, key, order));
    const actor = this.directory.authorize(session, "finance");
    ensure(
      actor.tenant === order.quote.tenant &&
        actor.tenant === order.tenant &&
        actor.user === order.acceptedBy &&
        actor.epoch === order.acceptedEpoch,
    );
    // Slot zero certifies complete tracking since acceptance. Never backfill.
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      // Concurrent repricing must not slip between a version check and insert.
      const result = this.#db
        .prepare(
          `INSERT INTO accepted_orders(id,tenant,request_key,quote_id,payload)
  SELECT ?,?,?,?,? WHERE coalesce((SELECT version FROM prices WHERE scope=?),1)=?`,
        )
        .run(
          order.id,
          actor.tenant,
          key,
          order.quote.id,
          JSON.stringify(order),
          priceKey(actor.tenant, order.quote),
          order.quote.version,
        );
      ensure(result.changes === 1);
      this.#db.prepare("INSERT INTO order_usage VALUES(?,0,'')").run(order.id);
      this.#db.exec("COMMIT");
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }
  #find(tenant: string, column: "request_key" | "id", value: string) {
    const row = this.#db
      .prepare(
        `SELECT id,quote_id,payload FROM accepted_orders WHERE tenant=? AND ${column}=?`,
      )
      .get(tenant, value);
    if (!row) return;
    const order: Order = JSON.parse(String(row.payload));
    ensure(
      order.tenant === tenant &&
        order.quote.tenant === tenant &&
        order.id === row.id &&
        order.quote.id === row.quote_id,
    );
    Object.freeze(order.quote);
    return Object.freeze(order);
  }
  // Trusted Quotes internals only. Finance DTOs stay off campaign routes.
  tracked(
    session: Session,
    id: string,
    key: symbol,
    action: "finance" | "campaign",
  ) {
    ensure(authorizedUsage(key));
    const { tenant } = this.directory.authorize(session, action);
    const order = this.#find(tenant, "id", id);
    ensure(
      order &&
        this.#db
          .prepare("SELECT 1 FROM order_usage WHERE order_id=? AND slot=0")
          .get(id),
    );
    return order;
  }
  // Serialize the indexed tail lookup and append in one write statement.
  recordUsage(order: Order, requestId: string, key: symbol) {
    ensure(authorizedUsage(key));
    const result = this.#db
      .prepare(
        `
      INSERT INTO order_usage(order_id,slot,request_id)
      SELECT a.id,u.slot+1,? FROM accepted_orders a JOIN order_usage u ON u.order_id=a.id
      WHERE a.id=? AND a.tenant=? AND u.slot=(SELECT max(slot) FROM order_usage WHERE order_id=a.id)
      AND u.slot<json_extract(a.payload,'$.quote.impressions')
      ON CONFLICT(order_id,request_id) DO NOTHING`,
      )
      .run(requestId, order.id, order.tenant);
    return result.changes === 1;
  }
  replay(session: Session, key: string) {
    const { tenant, user, epoch } = this.directory.authorize(
      session,
      "finance",
    );
    const prior = this.#find(tenant, "request_key", key);
    if (prior)
      ensure(prior.acceptedBy === user && prior.acceptedEpoch === epoch);
    return prior;
  }
  order(session: Session, id: string) {
    const { tenant } = this.directory.authorize(session, "finance");
    const order = this.#find(tenant, "id", id);
    ensure(order);
    return order;
  }
}
