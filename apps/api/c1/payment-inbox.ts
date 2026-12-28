import { createHmac, timingSafeEqual } from "node:crypto";
import {
  paymentId,
  type Notice,
  type Payment,
  type PayOrder,
} from "./payment-types.js";

type InboxPorts = {
  secret: Buffer;
  now?: () => number;
  receive: (notice: Notice) => Promise<void>;
  lookup: (transactionId: string) => Promise<Payment>;
  order: (orderId: string) => Promise<PayOrder>;
  reject: (notice: Notice, payment: Payment) => Promise<void>;
  settle: (notice: Notice, payment: Payment) => Promise<void>;
};
const context = { provider: "sim", mode: "sandbox", account: "pp" } as const;
const windowMs = 300_000;

export class InvalidPayment extends Error {}
function requireValid(value: unknown): asserts value {
  if (!value) throw new InvalidPayment("Invalid synthetic payment");
}
function noticeOf({ eventId, transactionId }: Notice): Notice {
  requireValid(paymentId(eventId) && paymentId(transactionId));
  return Object.freeze({ eventId, transactionId });
}
function body(notice: Notice) {
  return Buffer.from(JSON.stringify({ ...context, ...noticeOf(notice) }));
}
function digest(raw: Buffer, secret: Buffer, timestamp: string) {
  return createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(raw)
    .digest();
}

// Local simulator only. This is not a third-party provider protocol.
export function signedNotice(
  notice: Notice,
  secret: Buffer,
  nowMs = Date.now(),
) {
  requireValid(
    Buffer.isBuffer(secret) &&
      secret.length >= 32 &&
      Number.isSafeInteger(nowMs) &&
      nowMs >= 0,
  );
  const raw = body(notice);
  const mac = digest(raw, secret, String(nowMs));
  return { raw, signature: `t=${nowMs},v1=${mac.toString("hex")}` };
}

export class PaymentInbox {
  readonly #ports: InboxPorts;
  constructor(ports: InboxPorts) {
    requireValid(Buffer.isBuffer(ports.secret) && ports.secret.length >= 32);
    this.#ports = { ...ports, secret: Buffer.from(ports.secret) };
  }

  async accept(raw: Buffer, signature: string): Promise<Notice> {
    requireValid(
      Buffer.isBuffer(raw) &&
        raw.length > 0 &&
        raw.length <= 4096 &&
        typeof signature === "string",
    );
    const match = /^t=(0|[1-9][0-9]{0,15}),v1=([a-f0-9]{64})$/.exec(signature);
    requireValid(match);
    const timestamp = Number(match[1]);
    const now = (this.#ports.now ?? Date.now)();
    requireValid(
      Number.isSafeInteger(now) &&
        now >= 0 &&
        Number.isSafeInteger(timestamp) &&
        Math.abs(timestamp - now) <= windowMs,
    );
    const bytes = Buffer.from(raw);
    requireValid(
      timingSafeEqual(
        digest(bytes, this.#ports.secret, match[1]),
        Buffer.from(match[2], "hex"),
      ),
    );
    let parsed: Notice;
    try {
      parsed = JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new InvalidPayment("Invalid synthetic payment");
    }
    requireValid(parsed);
    const notice = noticeOf(parsed);
    // The simulator emits a single wire representation. Reject extra or
    // duplicate keys, alternate encodings and any different provider context.
    requireValid(bytes.equals(body(notice)));
    // The port must commit the event-to-transaction mapping before resolving.
    await this.#ports.receive(notice);
    return notice;
  }

  // Internal worker for the durable inbox, including replay after restart.
  // The settlement port must recheck the stored mapping and deduplicate
  // both the event and the provider transaction in the posting transaction.
  async process(stored: Notice): Promise<"settled" | "pending" | "failed"> {
    const notice = noticeOf(stored);
    const reply = await this.#ports.lookup(notice.transactionId);
    requireValid(reply);
    const payment: Payment = Object.freeze({
      transactionId: reply.transactionId,
      provider: reply.provider,
      mode: reply.mode,
      account: reply.account,
      currency: reply.currency,
      amount: reply.amount,
      tenant: reply.tenant,
      orderId: reply.orderId,
      status: reply.status,
    });
    requireValid(
      payment.transactionId === notice.transactionId &&
        payment.provider === context.provider &&
        payment.account === context.account &&
        payment.mode === context.mode &&
        payment.currency === "PLN" &&
        paymentId(payment.orderId) &&
        paymentId(payment.tenant) &&
        Number.isSafeInteger(payment.amount) &&
        payment.amount > 0,
    );
    const order = await this.#ports.order(payment.orderId);
    requireValid(
      order &&
        order.orderId === payment.orderId &&
        order.tenant === payment.tenant &&
        order.amount === payment.amount,
    );
    if (payment.status === "pending") return "pending";
    if (payment.status === "failed") {
      await this.#ports.reject(notice, payment);
      return "failed";
    }
    requireValid(payment.status === "paid");
    await this.#ports.settle(notice, payment);
    return "settled";
  }
}
