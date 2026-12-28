import { Claims } from "./claims.js";
import type { Session } from "./company.js";
import type { Quotes } from "./quotes.js";
import type { Settlement } from "./settlement.js";

const underlying = new WeakMap<EvidenceClaims, Claims>();
export class EvidenceClaims {
  readonly #claims: Claims;
  constructor(...args: ConstructorParameters<typeof Claims>) {
    this.#claims = new Claims(...args);
    underlying.set(this, this.#claims);
  }
  close() {
    this.#claims.close();
  }
  guard(...args: Parameters<Claims["guard"]>) {
    return this.#claims.guard(...args);
  }
  canServe() {
    return this.#claims.canServe();
  }
  registerCorrection(...args: Parameters<Claims["registerCorrection"]>) {
    this.#claims.registerCorrection(...args);
  }
  refund(...args: Parameters<Claims["refund"]>) {
    this.#claims.refund(...args);
  }
  approve(...args: Parameters<Claims["approve"]>) {
    this.#claims.approve(...args);
  }
  confirm(...args: Parameters<Claims["confirm"]>) {
    this.#claims.confirm(...args);
  }
  dispute(..._args: Parameters<Claims["dispute"]>): never {
    throw Error("Missing evidence");
  }
  resolve(...args: Parameters<Claims["resolve"]>) {
    this.#claims.resolve(...args);
  }
  snapshot(session: Session) {
    return this.#claims.snapshot(session);
  }
}

// These three trusted dependencies are supplied by the pilot composition root.
// Only the case request comes from the finance user.
export async function openDispute(
  claims: EvidenceClaims,
  quotes: Quotes,
  ledger: Pick<Settlement, "history">,
  session: Session,
  input: Omit<Parameters<Claims["dispute"]>[1], "acceptanceId">,
) {
  const request = structuredClone(input);
  if (
    Object.hasOwn(request, "acceptanceId") ||
    !Array.isArray(request.deliveryIds) ||
    request.deliveryIds.length === 0 ||
    request.deliveryIds.length > 10000
  )
    throw Error("Invalid case");
  const { tenant, orderId, transactionId, paid } = claims.snapshot(session);
  const order = quotes.order(session, orderId);
  const { quote } = order;
  if (
    order.tenant !== tenant ||
    quote.tenant !== tenant ||
    quote.gross !== paid
  )
    throw Error("Acceptance mismatch");
  const history = await ledger.history();
  const charges = new Map(
    history
      .filter((row) => row.kind === "charge")
      .map((row) => [row.eventId, row]),
  );
  const deliveries = Array.from(request.deliveryIds, (event) => {
    const row = charges.get(event);
    if (
      !row?.occurrence ||
      row.tenant !== tenant ||
      row.orderId !== orderId ||
      row.transactionId !== transactionId ||
      row.net !== quote.net ||
      row.tax !== quote.tax ||
      row.taxBps !== quote.taxBps ||
      row.cpm !== quote.cpm
    )
      throw Error("Missing matching charge");
    return row;
  });
  // Claims rechecks live membership and available funds after the asynchronous read.
  const domain = underlying.get(claims);
  if (!domain) throw Error("Missing evidence");
  domain.dispute(session, { ...request, acceptanceId: order.id });
  const dispute = claims
    .snapshot(session)
    .disputes.find((row) => row.id === request.id);
  if (!dispute) throw Error("Missing case");
  return { order, deliveries, dispute };
}
