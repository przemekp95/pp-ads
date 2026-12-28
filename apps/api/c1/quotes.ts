import { randomUUID } from "node:crypto";
import type { CompanyDirectory, Session } from "./company.js";

const base = {
  "pre-roll": 2500,
  "mid-roll": 3000,
  "post-roll": 1500,
  live: 2500,
};
const periods = { day: 86400000, week: 604800000 };
export type Scope = Readonly<{
  placement: keyof typeof base;
  format: "video" | "audio";
  period: keyof typeof periods;
  targeting: "all" | "context";
}>;
type Request = Scope & { net: number };
type Acceptance = { quoteId: string; version: number; key: string };
export type Quote = Readonly<
  Request & {
    id: string;
    tenant: string;
    version: number;
    currency: "PLN";
    cpm: number;
    taxBps: number;
    tax: number;
    gross: number;
    impressions: number;
    issuedAt: number;
    expiresAt: number;
    terms: string;
  }
>;
export type Order = Readonly<{
  id: string;
  tenant: string;
  quote: Quote;
  acceptedAt: number;
  acceptedBy: string;
  acceptedEpoch: number;
  endsAt: number;
}>;
const fields = ["placement", "format", "period", "targeting"];
function exact(value: object, keys: string[]) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}
function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error("Quote refused");
}
function scopeOf({ placement, format, period, targeting }: Scope): Scope {
  ensure(
    typeof placement === "string" &&
      Object.hasOwn(base, placement) &&
      (format === "video" || format === "audio") &&
      (period === "day" || period === "week") &&
      (targeting === "all" || targeting === "context"),
  );
  return { placement, format, period, targeting };
}
function index(tenant: string, s: Scope) {
  return JSON.stringify([tenant, s.placement, s.format, s.period, s.targeting]);
}
const token = (key: string) =>
  typeof key === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(key);

// Single-process synthetic pilot. All prices and order amounts are in grosz.
export class Quotes {
  readonly #offers = new Map<string, Quote>();
  readonly #orders = new Map<string, Order>();
  readonly #accepted = new Set<string>();
  readonly #replays = new Map<string, Order>();
  readonly #rates = new Map<string, { cpm: number; version: number }>();
  readonly #coverage = new Map<string, Set<string>>();
  constructor(
    private readonly directory: CompanyDirectory,
    private readonly now: () => number,
    private readonly taxBps: number,
    private readonly gate?: {
      canCharge(): boolean;
      summary?(id: string): Promise<{ credit: number }>;
    },
  ) {
    ensure(Number.isInteger(taxBps) && taxBps >= 0 && taxBps <= 10000);
  }
  #time() {
    const ms = this.now();
    ensure(
      Number.isSafeInteger(ms) &&
        ms >= 0 &&
        ms <= Number.MAX_SAFE_INTEGER - periods.week,
    );
    return ms;
  }
  #price(tenant: string, s: Scope) {
    return (
      this.#rates.get(index(tenant, s)) ?? {
        version: 1,
        cpm:
          base[s.placement] -
          (s.format === "audio" ? 100 : 0) -
          (s.period === "week" ? 100 : 0) +
          (s.targeting === "context" ? 200 : 0),
      }
    );
  }
  reprice(session: Session, input: Scope, cpm: number): number {
    const { tenant } = this.directory.authorize(session, "operator");
    ensure(exact(input, fields) && Number.isSafeInteger(cpm) && cpm > 0);
    const scope = scopeOf(input);
    const version = this.#price(tenant, scope).version + 1;
    this.#rates.set(index(tenant, scope), { cpm, version });
    return version;
  }
  quote(session: Session, input: Request): Quote {
    const { tenant } = this.directory.authorize(session, "campaign");
    ensure(exact(input, [...fields, "net"]));
    const scope = scopeOf(input);
    const { net } = input;
    ensure(Number.isSafeInteger(net) && net >= 10000);
    const { cpm, version } = this.#price(tenant, scope);
    const tax = Number((BigInt(net) * BigInt(this.taxBps) + 5000n) / 10000n);
    const gross = net + tax;
    const impressions = Number((BigInt(net) * 1000n) / BigInt(cpm));
    ensure(
      Number.isSafeInteger(gross) &&
        Number.isSafeInteger(impressions) &&
        impressions > 0,
    );
    const issuedAt = this.#time();
    const offer: Quote = Object.freeze({
      ...scope,
      id: randomUUID(),
      tenant,
      version,
      currency: "PLN",
      net,
      cpm,
      taxBps: this.taxBps,
      tax,
      gross,
      impressions,
      issuedAt,
      expiresAt: issuedAt + 900000,
      terms:
        scope.format === "audio"
          ? "Symulacja B2B. Wycena audio tylko do podglądu. Zamówienia audio są niedostępne."
          : "Symulacja B2B. Liczba emisji jest limitem. Za niedostarczone emisje przewidziano zwrot niewykorzystanej kwoty wraz z korektą podatku. Bez przeniesienia salda i odnowienia.",
    });
    this.#offers.set(offer.id, offer);
    return offer;
  }
  accept(session: Session, input: Acceptance): Order {
    const { tenant, user, epoch } = this.directory.authorize(
      session,
      "finance",
    );
    ensure(exact(input, ["quoteId", "version", "key"]));
    const { quoteId, version, key } = input;
    const quote = this.#offers.get(quoteId);
    ensure(
      token(key) &&
        quote &&
        quote.tenant === tenant &&
        quote.format === "video" &&
        quote.version === version,
    );
    const replayKey = JSON.stringify([tenant, key]);
    const prior = this.#replays.get(replayKey);
    if (prior) {
      ensure(
        prior.quote.id === quoteId &&
          prior.acceptedBy === user &&
          prior.acceptedEpoch === epoch,
      );
      return prior;
    }
    ensure(this.gate === undefined || this.gate.canCharge() === true);
    const acceptedAt = this.#time();
    ensure(
      !this.#accepted.has(quoteId) &&
        acceptedAt >= quote.issuedAt &&
        acceptedAt < quote.expiresAt &&
        this.#price(tenant, quote).version === version,
    );
    const order = Object.freeze({
      id: randomUUID(),
      tenant,
      quote,
      acceptedBy: user,
      acceptedEpoch: epoch,
      acceptedAt,
      endsAt: acceptedAt + periods[quote.period],
    });
    this.#orders.set(order.id, order);
    this.#accepted.add(quoteId);
    this.#replays.set(replayKey, order);
    return order;
  }
  #owned(tenant: string, id: string) {
    const order = this.#orders.get(id);
    ensure(order && order.tenant === tenant);
    return order;
  }
  order(session: Session, id: string): Order {
    return this.#owned(this.directory.authorize(session, "read").tenant, id);
  }
  payable(session: Session, id: string): Order {
    const order = this.#owned(
      this.directory.authorize(session, "finance").tenant,
      id,
    );
    ensure(this.#active(order));
    return order;
  }
  #active(order: Order) {
    const ms = this.#time();
    return (
      this.directory.ready(order.tenant) &&
      order.acceptedAt <= ms &&
      ms < order.endsAt
    );
  }
  // Only immutable credit is cached. Rechecking must never replenish usage.
  async confirm(session: Session, id: string) {
    const { tenant } = this.directory.authorize(session, "campaign");
    const order = this.#owned(tenant, id);
    ensure(this.gate?.summary);
    const { credit } = await this.gate.summary(id);
    ensure(this.directory.authorize(session, "campaign").tenant === tenant);
    if (credit !== order.quote.gross || !this.#active(order)) return false;
    if (!this.#coverage.has(id)) this.#coverage.set(id, new Set());
    return true;
  }
  // No payment, balance transfer or renewal. Replaying a grant preserves usage.
  cover(session: Session, id: string, gross: number): void {
    ensure(!this.gate);
    const { tenant } = this.directory.authorize(session, "operator");
    const order = this.#owned(tenant, id);
    ensure(gross === order.quote.gross && this.#active(order));
    if (!this.#coverage.has(id)) this.#coverage.set(id, new Set());
  }
  // Trusted internal caller supplies the approved scope and tenant after moderation.
  consume(
    tenant: string,
    id: string,
    scope: Scope,
    requestId: string,
  ): boolean {
    const order = this.#orders.get(id);
    const used = this.#coverage.get(id);
    if (
      !order ||
      order.tenant !== tenant ||
      !used ||
      !exact(scope, fields) ||
      !token(requestId) ||
      !this.#active(order)
    )
      return false;
    const q = order.quote;
    if (
      scope.placement !== q.placement ||
      scope.format !== q.format ||
      scope.period !== q.period ||
      scope.targeting !== q.targeting ||
      used.has(requestId) ||
      used.size >= q.impressions
    )
      return false;
    used.add(requestId);
    return true;
  }
}
