import type db from "oracledb";
import {
  type Notice,
  type Payment,
  type PayOrder,
  paymentId,
} from "./payment-types.js";

// Disposable simulator only. One global order namespace, one account, PLN.
export async function provisionPayments(c: db.Connection) {
  await c.execute(`create table c2_order (
 order_id varchar2(128) primary key,
 tenant_id varchar2(128) not null,
 amount number(16) not null check(amount between 1 and 9007199254740991))`);
  await c.execute(`create table c2_inbox (
 event_id varchar2(128) primary key,
 tx_id varchar2(128) not null,
 received_at timestamp with time zone default systimestamp not null,
 settled number(1) default 0 not null check(settled in (0,1,2)),
 unique(event_id,tx_id))`);
  await c.execute(`create table c2_outcome (
 tx_id varchar2(128) primary key,
 order_id varchar2(128) not null references c2_order(order_id),
 outcome number(1) not null check(outcome in (1,2)),
 unique(tx_id,order_id,outcome))`);
  // One immutable paired transfer represents both sides. The matched amount is
  // fixed by the immutable order. No balance to update outside this transaction.
  await c.execute(`create table c2_transfer (
 provider_id varchar2(8) default 'sim' not null check(provider_id='sim'),
 account_id varchar2(8) default 'pp' not null check(account_id='pp'),
 operation_kind varchar2(8) default 'capture' not null check(operation_kind='capture'),
 tx_id varchar2(128) not null,
 event_id varchar2(128) not null,
 order_id varchar2(128) not null references c2_order(order_id),
 outcome number(1) default 1 not null check(outcome=1),
 foreign key(tx_id,order_id,outcome) references c2_outcome(tx_id,order_id,outcome),
 debit_code varchar2(8) default 'cash' not null check(debit_code='cash'),
 credit_code varchar2(8) not null check(credit_code in ('credit','excess')),
 primary key(provider_id,account_id,operation_kind,tx_id),
 foreign key(event_id,tx_id) references c2_inbox(event_id,tx_id))`);
  await c.execute(
    "create unique index c2_one_credit on c2_transfer(case when credit_code='credit' then order_id end)",
  );
  await c.execute(
    "create index c2_by_order on c2_transfer(order_id,credit_code)",
  );
  for (const table of ["c2_order", "c2_outcome", "c2_transfer"])
    await c.execute(`create trigger ${table}_sealed before update or delete on ${table}
 begin raise_application_error(-20001,'immutable journal'); end;`);
  await c.execute(`create trigger c2_inbox_sealed before update or delete on c2_inbox for each row
 begin
 if deleting or updating('EVENT_ID') or updating('TX_ID') or updating('RECEIVED_AT') or :old.settled<>0 or :new.settled not in (1,2) then
 raise_application_error(-20001,'immutable receipt'); end if;
 end;`);
}

function validateOrder({ tenant, orderId, amount }: PayOrder) {
  if (
    !paymentId(tenant) ||
    !paymentId(orderId) ||
    !Number.isSafeInteger(amount) ||
    amount <= 0
  )
    throw Error("invalid order");
  return { tenant, orderId, amount };
}
function receipt({ eventId, transactionId }: Notice) {
  if (!paymentId(eventId) || !paymentId(transactionId))
    throw Error("invalid notice");
  return { eid: eventId, tx: transactionId };
}

// A connection belongs exclusively to this adapter. Serialize whole
// transactions, not individual SQL calls, when deliveries overlap.
export class PaymentLedger {
  #tail = Promise.resolve();
  constructor(private readonly c: db.Connection) {}
  #transaction<T>(work: () => Promise<T>) {
    const result = this.#tail.then(async () => {
      try {
        const value = await work();
        await this.c.commit();
        return value;
      } catch (error) {
        await this.c.rollback();
        throw error;
      }
    });
    this.#tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  #insertOnce(
    insert: string,
    match: string,
    bind: Record<string, string | number>,
  ) {
    return this.#transaction(async () => {
      try {
        await this.c.execute(insert, bind, { autoCommit: false });
      } catch (error) {
        if ((error as db.DBError).errorNum !== 1) throw error;
        if (!(await this.c.execute(match, bind)).rows?.length)
          throw Error("conflicting registration");
      }
    });
  }
  async register(input: PayOrder) {
    await this.#insertOnce(
      "insert into c2_order(order_id,tenant_id,amount) values(:orderId,:tenant,:amount)",
      "select 1 from c2_order where order_id=:orderId and tenant_id=:tenant and amount=:amount",
      validateOrder(input),
    );
  }
  async orders(): Promise<PayOrder[]> {
    return this.#transaction(async () => {
      const result = await this.c.execute<[string, string, number]>(
        "select order_id,tenant_id,amount from c2_order order by order_id",
      );
      return (result.rows ?? []).map(([orderId, tenant, amount]) => ({
        orderId,
        tenant,
        amount,
      }));
    });
  }
  async order(orderId: string): Promise<PayOrder | undefined> {
    if (!paymentId(orderId)) throw Error("invalid order");
    return this.#transaction(async () => {
      const row = (
        await this.c.execute<[string, number]>(
          "select tenant_id,amount from c2_order where order_id=:orderId",
          { orderId },
        )
      ).rows?.[0];
      return row && { orderId, tenant: row[0], amount: row[1] };
    });
  }
  async receive(n: Notice) {
    await this.#insertOnce(
      "insert into c2_inbox(event_id,tx_id) values(:eid,:tx)",
      "select 1 from c2_inbox where event_id=:eid and tx_id=:tx",
      receipt(n),
    );
  }
  async pending(): Promise<Notice[]> {
    return this.#transaction(async () => {
      const result = await this.c.execute<[string, string]>(
        "select event_id,tx_id from c2_inbox where settled=0 order by received_at,event_id",
      );
      return (result.rows ?? []).map(([eventId, transactionId]) => ({
        eventId,
        transactionId,
      }));
    });
  }
  async settle(n: Notice, p: Payment) {
    await this.#finalize(n, p, "paid");
  }
  async reject(n: Notice, p: Payment) {
    await this.#finalize(n, p, "failed");
  }
  async #finalize(n: Notice, p: Payment, status: "paid" | "failed") {
    const outcome = status === "paid" ? 1 : 2;
    const bind = receipt(n);
    const { orderId, tenant, amount } = validateOrder(p);
    if (
      p.provider !== "sim" ||
      p.account !== "pp" ||
      p.mode !== "sandbox" ||
      p.currency !== "PLN" ||
      p.status !== status ||
      p.transactionId !== bind.tx
    )
      throw Error("unconfirmed payment");
    await this.#transaction(async () => {
      const order = await this.c.execute(
        "select 1 from c2_order where order_id=:orderId and tenant_id=:tenant and amount=:amount for update",
        { orderId, tenant, amount },
      );
      if (!order.rows?.length) throw Error("order mismatch");
      const inbox = await this.c.execute<[number]>(
        "select settled from c2_inbox where event_id=:eid and tx_id=:tx for update",
        bind,
      );
      const event = inbox.rows?.[0];
      if (!event) throw Error("missing receipt");
      const prior = await this.c.execute<[string, number]>(
        "select order_id,outcome from c2_outcome where tx_id=:tx",
        { tx: bind.tx },
      );
      const previous = prior.rows?.[0];
      if (previous && (previous[0] !== orderId || previous[1] !== outcome))
        throw Error("conflicting outcome");
      if (event[0] && (!previous || event[0] !== outcome))
        throw Error("inconsistent receipt");
      // The order lock serializes matching retries. The primary key also
      // excludes concurrent attempts to reuse a transaction on another order.
      if (!previous)
        await this.c.execute(
          "insert into c2_outcome(tx_id,order_id,outcome) values(:tx,:orderId,:outcome)",
          { tx: bind.tx, orderId, outcome },
          { autoCommit: false },
        );
      if (!previous && status === "paid") {
        await this.c.execute(
          `insert into c2_transfer(order_id,event_id,tx_id,credit_code)
 select :orderId,:eid,:tx,case when count(*)=0 then 'credit' else 'excess' end
 from c2_transfer where order_id=:orderId and credit_code='credit'`,
          { ...bind, orderId },
          { autoCommit: false },
        );
      }
      if (!event[0]) {
        const update = await this.c.execute(
          "update c2_inbox set settled=:outcome where event_id=:eid and tx_id=:tx and settled=0",
          { ...bind, outcome },
          { autoCommit: false },
        );
        if (update.rowsAffected !== 1) throw Error("receipt changed");
      }
    });
  }
  async summary(orderId: string) {
    if (!paymentId(orderId)) throw Error("invalid order");
    return this.#transaction(async () => {
      const result = await this.c.execute<[number, number]>(
        `select
 sum(case when t.credit_code='credit' then o.amount else 0 end),
 sum(case when t.credit_code='excess' then o.amount else 0 end)
 from c2_order o left join c2_transfer t on o.order_id=t.order_id
 where o.order_id=:orderId group by o.order_id`,
        { orderId },
      );
      const row = result.rows?.[0];
      if (!row?.every(Number.isSafeInteger)) throw Error("unavailable balance");
      return { credit: row[0], excess: row[1] };
    });
  }
}
