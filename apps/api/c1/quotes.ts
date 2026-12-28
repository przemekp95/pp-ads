import { randomUUID } from "node:crypto";
import type { OrderStore } from "./order-store.js";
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
export function priceKey(tenant: string, s: Scope) {
  return JSON.stringify([tenant, s.placement, s.format, s.period, s.targeting]);
}
const token = (key: string) =>
  typeof key === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(key);

const usageKey = Symbol();
export function authorizedUsage(key: symbol) {
  return key === usageKey;
}
// Only accept() can issue a write for the exact snapshot and request key.
const pending = new WeakMap<Order, { store: OrderStore; key: string }>();
export function authorizedWrite(store: OrderStore, key: string, order: Order) {
  const approval = pending.get(order);
  return approval?.store === store && approval.key === key;
}

// Single-process synthetic pilot. All prices and order amounts are in grosz.
export class Quotes {
  readonly #offers = new Map<string, Quote>();
  readonly #orders = new Map<string, Order>();
  readonly #accepted = new Set<string>();
  readonly #replays = new Map<string, Order>();
  readonly #rates = new Map<string, { cpm: number; version: number }>();
  readonly #coverage = new Set<string>();
  readonly #usage = new Map<string, Set<string>>();
  constructor(
    private readonly directory: CompanyDirectory,
    private readonly now: () => number,
    private readonly taxBps: number,
    private readonly gate?: {
      canCharge(): boolean;
      summary?(id: string): Promise<{ credit: number }>;
    },
    private readonly store?: OrderStore,
  ) {
    ensure(!store || store.boundTo(directory));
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
      this.store?.rate(priceKey(tenant, s)) ??
      this.#rates.get(priceKey(tenant, s)) ?? {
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
    if (this.store) return this.store.reprice(session, scope, cpm);
    const version = this.#price(tenant, scope).version + 1;
    this.#rates.set(priceKey(tenant, scope), { cpm, version });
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
  present(session: Session, quoteId: string): string {
    const { tenant } = this.directory.authorize(session, "finance");
    const q = this.#offers.get(quoteId);
    ensure(q && q.tenant === tenant);
    const ms = this.#time();
    ensure(
      ms >= q.issuedAt &&
        ms < q.expiresAt &&
        this.#price(tenant, q).version === q.version,
    );
    const pln = (value: number) =>
      `${BigInt(value) / 100n},${String(value % 100).padStart(2, "0")} PLN`;
    const period = q.period === "day" ? "doba" : "tydzień";
    const targeting = q.targeting === "all" ? "wszyscy" : "kontekst";
    return [
      `Oferta ${q.id} · wersja ${q.version} · ${q.placement} · ${q.format} · ${period} · ${targeting}`,
      `CPM ${pln(q.cpm)} · limit ${q.impressions} emisji`,
      `Netto ${pln(q.net)} · podatek ${pln(q.tax)} · brutto ${pln(q.gross)}`,
      `Oferta wygasa ${new Date(q.expiresAt).toISOString()}.`,
      q.terms,
    ].join("\n");
  }
  accept(session: Session, input: Acceptance): Order {
    const { tenant, user, epoch } = this.directory.authorize(
      session,
      "finance",
    );
    ensure(exact(input, ["quoteId", "version", "key"]));
    const { quoteId, version, key } = input;
    ensure(token(key) && token(quoteId) && Number.isSafeInteger(version));
    if (this.store) {
      const saved = this.store.replay(session, key);
      if (saved) {
        ensure(
          saved.tenant === tenant &&
            saved.quote.id === quoteId &&
            saved.quote.version === version,
        );
        return saved;
      }
    }
    const quote = this.#offers.get(quoteId);
    ensure(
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
    if (this.store) {
      pending.set(order, { store: this.store, key });
      try {
        this.store.append(session, key, order);
      } finally {
        pending.delete(order);
      }
    }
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
    if (this.store) return this.store.order(session, id);
    return this.#owned(this.directory.authorize(session, "read").tenant, id);
  }
  payable(session: Session, id: string): Order {
    // Recover checkout without repopulating volatile campaign coverage.
    const order = this.store
      ? this.store.tracked(session, id, usageKey, "finance")
      : this.#owned(this.directory.authorize(session, "finance").tenant, id);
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
    const order =
      this.store?.tracked(session, id, usageKey, "campaign") ??
      this.#owned(tenant, id);
    ensure(this.gate?.summary);
    const { credit } = await this.gate.summary(id);
    ensure(this.directory.authorize(session, "campaign").tenant === tenant);
    if (credit !== order.quote.gross || !this.#active(order)) {
      this.#coverage.delete(id);
      return false;
    }
    this.#orders.set(id, order);
    this.#coverage.add(id);
    return true;
  }
  // No payment, balance transfer or renewal. Replaying a grant preserves usage.
  cover(session: Session, id: string, gross: number): void {
    ensure(!this.gate);
    const { tenant } = this.directory.authorize(session, "operator");
    const order = this.#owned(tenant, id);
    ensure(gross === order.quote.gross && this.#active(order));
    this.#coverage.add(id);
  }
  // Trusted internal caller supplies the approved scope and tenant after moderation.
  consume(
    tenant: string,
    id: string,
    scope: Scope,
    requestId: string,
  ): boolean {
    const order = this.#orders.get(id);
    if (
      !order ||
      order.tenant !== tenant ||
      !this.#coverage.has(id) ||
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
      scope.targeting !== q.targeting
    )
      return false;
    if (this.store) return this.store.recordUsage(order, requestId, usageKey);
    const used = this.#usage.get(id) ?? new Set<string>();
    if (used.has(requestId) || used.size >= q.impressions) return false;
    used.add(requestId);
    this.#usage.set(id, used);
    return true;
  }
}
