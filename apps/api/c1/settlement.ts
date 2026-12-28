import type db from "oracledb";
import { paymentId } from "./payment-types.js";

type Terms = { net: number; tax: number; taxBps: number; cpm: number };
type Key = { tenant: string; orderId: string };
type Kind = "open" | "reserve" | "release" | "charge" | "close";
type Link = "document" | "payout";
type Row = [number, Kind, string | null, string | null, number, number];

function vat(net: number, bps: number) {
  return Number((BigInt(net) * BigInt(bps) + 5000n) / 10000n);
}
// Synthetic contract: prices in grosz per thousand; book exact micro-PLN.
// Round the aggregate service first, then tax. Return the original residual.
export function amounts(
  { net, tax, taxBps, cpm }: Terms,
  held: number,
  used: number,
  closed: boolean,
) {
  const total = net * 10000,
    price = cpm * 10;
  if (
    ![total, price, net, tax, taxBps, cpm, held, used].every(
      Number.isSafeInteger,
    ) ||
    net <= 0 ||
    price <= 0 ||
    taxBps < 0 ||
    taxBps > 10000 ||
    tax !== vat(net, taxBps) ||
    held < 0 ||
    used < 0 ||
    (closed && held !== 0)
  )
    throw Error("invalid settlement");
  const reservedMicro = price * held,
    usedMicro = price * used;
  if (reservedMicro + usedMicro > total) throw Error("insufficient funds");
  const left = total - reservedMicro - usedMicro;
  const usedNet = Number((BigInt(usedMicro) + 5000n) / 10000n);
  const usedTax = vat(usedNet, taxBps);
  const refundNet = closed ? net - usedNet : 0,
    refundTax = closed ? tax - usedTax : 0;
  return {
    closed,
    availableMicro: closed ? 0 : left,
    reservedMicro,
    usedMicro,
    withdrawnMicro: closed ? left : 0,
    usedNet,
    usedTax,
    refundNet,
    refundTax,
    refundGross: refundNet + refundTax,
  };
}

export async function provisionSettlement(c: db.Connection) {
  await c.execute(`create table c3_terms(
 order_id varchar2(128) primary key references c2_order(order_id),
 net number(16) not null check(net>0), tax_bps number(5) not null check(tax_bps between 0 and 10000),
 cpm number(16) not null check(cpm>0))`);
  await c.execute(`create table c3_step(
 order_id varchar2(128) not null references c3_terms(order_id),
 step_no number(16) not null, action_kind varchar2(8) not null,
 occurrence varchar2(128), event_id varchar2(128) unique,
 held_count number(16) not null check(held_count>=0),
 used_count number(16) not null check(used_count>=0),
 created_at timestamp with time zone default systimestamp not null,
 primary key(order_id,step_no),
 check((action_kind in ('open','close') and occurrence is null and event_id is null)
 or (action_kind in ('reserve','release') and occurrence is not null and event_id is null)
 or (action_kind='charge' and occurrence is not null and event_id is not null)))`);
  await c.execute(`create unique index c3_reservation on c3_step(occurrence,
 case when action_kind='reserve' then 1 when action_kind in ('charge','release') then 2 end)`);
  await c.execute(`create table c3_reference(
 order_id varchar2(128) not null references c3_terms(order_id),
 ref_kind varchar2(8) not null check(ref_kind in ('document','payout')),
 ref_id varchar2(128) not null, primary key(ref_kind,ref_id))`);
  await c.execute("create index c3_reference_order on c3_reference(order_id)");
  for (const table of ["c3_terms", "c3_step", "c3_reference"])
    await c.execute(`create trigger ${table}_sealed before update or delete on ${table}
 begin raise_application_error(-20001,'immutable settlement'); end;`);
}

function id(value: string) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/.test(value)
  )
    throw Error("invalid reference");
  return value;
}
type Funding = Terms & Key & { transactionId: string };
function balance(f: Funding, row: Row) {
  return { ...f, ...amounts(f, row[4], row[5], row[1] === "close") };
}
const fields = "step_no,action_kind,occurrence,event_id,held_count,used_count";
const idle = { autoCommit: false };

// Dedicated connection. The C2 order lock serializes independent workers.
// Only the trusted pilot importer may pass accepted player events or terms.
export class Settlement {
  readonly #key: Key;
  static readonly #tails = new WeakMap<db.Connection, Promise<void>>();
  constructor(
    private readonly c: db.Connection,
    { tenant, orderId }: Key,
  ) {
    if (!paymentId(tenant) || !paymentId(orderId)) throw Error("invalid order");
    this.#key = { tenant, orderId };
  }
  #run<T>(fn: (funding: Funding, row: Row) => Promise<T>, terms?: Terms) {
    const pending = (Settlement.#tails.get(this.c) ?? Promise.resolve()).then(
      async () => {
        try {
          const funding = await this.#funding(terms);
          const latest = await this.c.execute<Row>(
            `select ${fields} from c3_step where order_id=:oid order by step_no desc fetch first 1 row only`,
            [funding.orderId],
          );
          const row = latest.rows?.[0];
          if (!row) throw Error("missing settlement");
          const result = await fn(funding, row);
          await this.c.commit();
          return result;
        } catch (error) {
          await this.c.rollback();
          throw error;
        }
      },
    );
    Settlement.#tails.set(
      this.c,
      pending.then(
        () => {},
        () => {},
      ),
    );
    return pending;
  }
  async #funding(terms?: Terms): Promise<Funding> {
    const { orderId } = this.#key;
    const paid = await this.c.execute<[number, string]>(
      `select o.amount,t.tx_id from c2_order o join c2_transfer t on t.order_id=o.order_id
 where o.order_id=:orderId and o.tenant_id=:tenant and t.credit_code='credit' for update of o.amount`,
      this.#key,
    );
    const capture = paid.rows?.[0];
    if (!capture) throw Error("unfunded order");
    const [gross, transactionId] = capture;
    const stored = (
      await this.c.execute<[number, number, number]>(
        "select net,tax_bps,cpm from c3_terms where order_id=:oid",
        [orderId],
      )
    ).rows?.[0];
    if (!stored) {
      if (!terms || terms.net + terms.tax !== gross)
        throw Error("missing or mismatched terms");
      await this.c.execute(
        "insert into c3_terms(order_id,net,tax_bps,cpm) values(:a,:b,:c,:d)",
        [orderId, terms.net, terms.taxBps, terms.cpm],
        idle,
      );
      await this.#append(orderId, [1, "open", null, null, 0, 0]);
      return { ...this.#key, transactionId, ...terms };
    }
    const [net, taxBps, cpm] = stored;
    if (
      terms &&
      (terms.net !== net || terms.taxBps !== taxBps || terms.cpm !== cpm)
    )
      throw Error("changed terms");
    return { ...this.#key, transactionId, net, taxBps, cpm, tax: gross - net };
  }
  async #append(orderId: string, row: Row) {
    await this.c.execute(
      `insert into c3_step(order_id,${fields}) values(:a,:b,:c,:d,:e,:f,:g)`,
      [orderId, ...row],
      idle,
    );
  }
  async open({
    net,
    tax,
    cpm,
    taxBps = 2300,
  }: Omit<Terms, "taxBps"> & { taxBps?: number }) {
    const terms = { net, tax, cpm, taxBps };
    amounts(terms, 0, 0, false);
    return this.#run(async (f, row) => balance(f, row), terms);
  }
  summary() {
    return this.#run(async (f, row) => balance(f, row));
  }
  async reserve(occurrence: string) {
    return this.#change("reserve", id(occurrence));
  }
  async release(occurrence: string) {
    return this.#change("release", id(occurrence));
  }
  async charge(occurrence: string, eventId: string) {
    return this.#change("charge", id(occurrence), id(eventId));
  }
  close() {
    return this.#change("close", null);
  }
  #change(
    kind: Exclude<Kind, "open">,
    occurrence: string | null,
    eventId: string | null = null,
  ) {
    return this.#run(async (f, row) => {
      const [step, current, , , held, used] = row;
      if (occurrence) {
        const prior =
          (
            await this.c.execute<[Kind, string | null]>(
              "select action_kind,event_id from c3_step where occurrence=:occ and order_id=:oid",
              [occurrence, f.orderId],
            )
          ).rows ?? [];
        if (prior.some(([k, e]) => k === kind && e === eventId))
          return balance(f, row);
        if (
          kind !== "reserve" &&
          (prior.length !== 1 || prior[0][0] !== "reserve")
        )
          throw Error("missing or spent reservation");
      }
      if (current === "close") {
        if (kind === "close") return balance(f, row);
        throw Error("closed order");
      }
      const next: Row = [
        step + 1,
        kind,
        occurrence,
        eventId,
        kind === "close" ? 0 : held + (kind === "reserve" ? 1 : -1),
        used + Number(kind === "charge"),
      ];
      const result = balance(f, next);
      await this.#append(f.orderId, next);
      return result;
    });
  }
  history() {
    return this.#run(async (f) => {
      const rows =
        (
          await this.c.execute<Row>(
            `select ${fields} from c3_step where order_id=:oid order by step_no`,
            [f.orderId],
          )
        ).rows ?? [];
      return rows.map((row) => ({
        ...balance(f, row),
        step: row[0],
        kind: row[1],
        occurrence: row[2],
        eventId: row[3],
      }));
    });
  }
  async link(kind: Link, reference: string) {
    id(reference);
    if (kind !== "document" && kind !== "payout") throw Error("invalid link");
    await this.#run(async (f, row) => {
      if (row[1] !== "close") throw Error("not closed");
      const existing = (
        await this.c.execute<[string]>(
          "select order_id from c3_reference where ref_kind=:k and ref_id=:r",
          [kind, reference],
        )
      ).rows?.[0];
      if (existing && existing[0] !== f.orderId)
        throw Error("reference conflict");
      if (!existing)
        await this.c.execute(
          "insert into c3_reference(order_id,ref_kind,ref_id) values(:a,:b,:c)",
          [f.orderId, kind, reference],
          idle,
        );
    });
  }
  links() {
    return this.#run(async (f) => {
      const rows =
        (
          await this.c.execute<[Link, string]>(
            "select ref_kind,ref_id from c3_reference where order_id=:oid order by ref_kind,ref_id",
            [f.orderId],
          )
        ).rows ?? [];
      return rows.map(([kind, id]) => ({ kind, id }));
    });
  }
}
