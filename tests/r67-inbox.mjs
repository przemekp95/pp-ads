import { DatabaseSync } from "node:sqlite";
import { PaymentInbox } from "../apps/api/c1/payment-inbox.ts";

// Local durable ports for the existing C2 worker. No Oracle or provider transport.
export function openJournal(dir, provider, secret) {
  const db = new DatabaseSync(dir + "/drill.sqlite");
  db.exec(`
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS timeline(seq INTEGER PRIMARY KEY, entry TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS orders(orderId TEXT PRIMARY KEY, tenant TEXT NOT NULL, amount INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS receipts(eventId TEXT PRIMARY KEY, transactionId TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS credits(transactionId TEXT PRIMARY KEY, orderId TEXT UNIQUE REFERENCES orders(orderId), amount INTEGER NOT NULL) STRICT;`);
  const inbox = new PaymentInbox({
    secret,
    receive: async ({ eventId, transactionId }) => {
      const result = db
        .prepare(
          `INSERT INTO receipts VALUES(?,?) ON CONFLICT(eventId)
       DO UPDATE SET transactionId=excluded.transactionId WHERE transactionId=excluded.transactionId`,
        )
        .run(eventId, transactionId);
      if (!result.changes) throw Error("conflicting receipt");
    },
    lookup: async (id) => provider.payment(id),
    order: async (id) =>
      db.prepare("SELECT * FROM orders WHERE orderId=?").get(id),
    reject: async () => {
      throw Error("unexpected failed payment");
    },
    settle: async (n, p) => {
      const result = db
        .prepare(
          `INSERT INTO credits SELECT transactionId,?,? FROM receipts WHERE eventId=? AND transactionId=?
        ON CONFLICT(transactionId) DO UPDATE SET amount=excluded.amount WHERE amount=excluded.amount AND orderId=excluded.orderId`,
        )
        .run(p.orderId, p.amount, n.eventId, n.transactionId);
      if (!result.changes) throw Error("unverified credit");
    },
  });
  return {
    order(gate, order) {
      gate.order();
      db.prepare("INSERT INTO orders VALUES(?,?,?)").run(
        order.orderId,
        order.tenant,
        order.amount,
      );
      return provider.open(order, order.orderId);
    },
    async receive({ raw, signature }) {
      await inbox.accept(raw, signature);
    },
    async replay() {
      for (const row of db
        .prepare("SELECT * FROM receipts ORDER BY eventId")
        .all()) {
        if ((await inbox.process(row)) !== "settled") throw Error("unsettled");
      }
    },
    record(row) {
      db.prepare("INSERT INTO timeline(entry) VALUES(?)").run(
        JSON.stringify(row),
      );
    },
    snapshot() {
      return {
        events: db
          .prepare("SELECT entry FROM timeline ORDER BY seq")
          .all()
          .map((row) => JSON.parse(row.entry)),
        receipts: db.prepare("SELECT * FROM receipts ORDER BY eventId").all(),
        credits: db.prepare("SELECT * FROM credits ORDER BY orderId").all(),
      };
    },
    close() {
      db.close();
    },
  };
}
