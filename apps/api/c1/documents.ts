// Disposable synthetic records only. No tax rules, invoice generation or network.
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { CompanyDirectory, Session } from "./company.js";
import { paymentId } from "./payment-types.js";

type Amounts = {
  net: number;
  tax: number;
  refundNet: number;
  refundTax: number;
};
type Request = {
  orderId: string;
  key: string;
  kind: "advance" | "final" | "correction";
  original?: string;
  requiresReceipt: boolean;
};
type Status = "pending" | "offline" | "accepted" | "rejected";
type Item = Readonly<
  Omit<Request, "key" | "original"> & {
    number: string;
    original: string | null;
    net: number;
    tax: number;
    status: Status;
    ksef: string | null;
    upo: string | null;
  }
>;
function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Test document unavailable");
}
export class Documents {
  readonly #db: DatabaseSync;
  constructor(
    private readonly directory: CompanyDirectory,
    dir: string,
    private readonly settlement: (
      tenant: string,
      orderId: string,
    ) => Amounts | undefined,
  ) {
    this.#db = new DatabaseSync(join(dir, "documents.sqlite"));
    this.#db.exec(`
 PRAGMA synchronous=FULL;
 PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS documents(
 tenant TEXT NOT NULL, number TEXT NOT NULL, orderId TEXT NOT NULL, requestKey TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('advance','final','correction')),
 original TEXT, requiresReceipt INTEGER NOT NULL CHECK(requiresReceipt IN(0,1)),
 net INTEGER NOT NULL, tax INTEGER NOT NULL,
 PRIMARY KEY(tenant,number), UNIQUE(tenant,requestKey), UNIQUE(tenant,orderId,kind),
 FOREIGN KEY(tenant,original) REFERENCES documents(tenant,number)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS history(
 seq INTEGER PRIMARY KEY, tenant TEXT NOT NULL, number TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','offline','accepted','rejected')),
 user TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(tenant,number,status),
 FOREIGN KEY(tenant,number) REFERENCES documents(tenant,number)
 ) STRICT;`);
  }
  close() {
    if (this.#db.isOpen) this.#db.close();
  }
  #write(work: () => Item) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const item = work();
      this.#db.exec("COMMIT");
      return item;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
  #read(tenant: string, number: string): Item {
    check(paymentId(number));
    const row = this.#db
      .prepare(
        `SELECT d.orderId,d.kind,d.original,d.requiresReceipt,d.net,d.tax,h.status
 FROM documents d JOIN history h USING(tenant,number)
 WHERE d.tenant=? AND d.number=? ORDER BY h.seq DESC LIMIT 1`,
      )
      .get(tenant, number);
    check(row);
    const requiresReceipt = row.requiresReceipt === 1;
    const receipt = requiresReceipt && row.status === "accepted";
    return Object.freeze({
      ...row,
      number,
      requiresReceipt,
      ksef: receipt ? `TEST-KSEF-${number}` : null,
      upo: receipt ? `TEST-UPO-${number}` : null,
    }) as Item;
  }
  #record(tenant: string, user: string, number: string, status: Status) {
    this.#db
      .prepare(
        "INSERT INTO history(tenant,number,status,user,at) VALUES (?,?,?,?,?)",
      )
      .run(tenant, number, status, user, Date.now());
    return this.#read(tenant, number);
  }
  issue(actor: Session, input: Request) {
    const { tenant, user } = this.directory.authorize(actor, "finance");
    const { key, orderId, kind, requiresReceipt, original } = input;
    const correction = kind === "correction";
    check(
      paymentId(key) &&
        paymentId(orderId) &&
        typeof requiresReceipt === "boolean" &&
        ["advance", "final", "correction"].includes(kind) &&
        Object.keys(input).length === (correction ? 5 : 4) &&
        ["key", "orderId", "kind", "requiresReceipt"].every((k) =>
          Object.hasOwn(input, k),
        ) &&
        (correction
          ? Object.hasOwn(input, "original") && paymentId(original)
          : original === undefined),
    );
    const amounts = this.settlement(tenant, orderId);
    check(amounts);
    const { net, tax, refundNet, refundTax } = amounts;
    check(this.directory.authorize(actor, "finance").tenant === tenant);
    return this.#write(() => {
      const prior = this.#db
        .prepare("SELECT number FROM documents WHERE tenant=? AND requestKey=?")
        .get(tenant, key);
      if (prior) {
        const saved = this.#read(tenant, String(prior.number));
        check(
          saved.orderId === orderId &&
            saved.kind === kind &&
            saved.original === (original ?? null) &&
            saved.requiresReceipt === requiresReceipt,
        );
        return saved;
      }
      check(
        [net, tax, refundNet, refundTax].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
          Number.isSafeInteger(net + tax) &&
          net + tax > 0 &&
          refundNet <= net &&
          refundTax <= tax,
      );
      if (correction) {
        check(original);
        const base = this.#read(tenant, original);
        check(
          base.orderId === orderId &&
            base.status === "accepted" &&
            base.kind !== "correction" &&
            base.net === net &&
            base.tax === tax &&
            refundNet + refundTax > 0,
        );
      }
      const number = `TEST-${randomUUID()}`;
      this.#db
        .prepare(
          "INSERT INTO documents(tenant,number,orderId,requestKey,kind,original,requiresReceipt,net,tax) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .run(
          tenant,
          number,
          orderId,
          key,
          kind,
          original ?? null,
          Number(requiresReceipt),
          correction ? -refundNet : net,
          correction ? -refundTax : tax,
        );
      return this.#record(tenant, user, number, "pending");
    });
  }
  resolve(actor: Session, number: string, status: Exclude<Status, "pending">) {
    const { tenant, user } = this.directory.authorize(actor, "operator");
    check(["accepted", "rejected", "offline"].includes(status));
    return this.#write(() => {
      const prior = this.#read(tenant, number);
      if (prior.status === status) return prior;
      check(prior.status === "pending" || prior.status === "offline");
      return this.#record(tenant, user, number, status);
    });
  }
  download(actor: Session, number: string) {
    return this.#read(
      this.directory.authorize(actor, "finance").tenant,
      number,
    );
  }
  history(actor: Session, number: string) {
    const { tenant } = this.directory.authorize(actor, "finance");
    check(paymentId(number));
    const rows = this.#db
      .prepare(
        "SELECT status,user,at FROM history WHERE tenant=? AND number=? ORDER BY seq",
      )
      .all(tenant, number);
    check(rows.length);
    return rows.map((row) => ({ ...row })) as {
      status: Status;
      user: string;
      at: number;
    }[];
  }
}
