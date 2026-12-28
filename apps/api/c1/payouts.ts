import { paymentId } from "./payment-types.js";

type Balance = { available: number; pending: number };
type Transfer = {
  id: string;
  amount: number;
  currency: string;
  settlementDay: string;
};
export type Movement = Transfer & {
  kind:
    | "capture"
    | "refund"
    | "fee"
    | "dispute"
    | "adjustment"
    | "payout"
    | "release";
  operationDay: string;
  bucket: keyof Balance;
};
export type DailyStatement = {
  day: string;
  owner: string;
  holidays?: readonly string[];
  opening: Balance;
  closing: Balance;
  ledger: readonly Movement[];
  provider: readonly Movement[];
  payouts: readonly Transfer[];
  bank: readonly Transfer[];
};

function validDay(day: string) {
  return (
    typeof day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
function deadline(day: string, holidays: readonly string[]) {
  const closed = new Set(holidays);
  const date = new Date(day);
  for (;;) {
    date.setUTCDate(date.getUTCDate() + 1);
    const next = date.toISOString().slice(0, 10);
    if (date.getUTCDay() % 6 !== 0 && !closed.has(next)) return next;
  }
}

function sameTransfer(a: Transfer, b: Transfer) {
  return (
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.settlementDay === b.settlementDay
  );
}

// The caller supplies four complete synthetic extracts for one Warsaw settlement
// day. Dates are local calendar labels, amounts are integer PLN grosz.
export function reconcilePayouts(s: DailyStatement) {
  const holidays = s.holidays ?? [];
  if (!validDay(s.day) || !paymentId(s.owner) || !holidays.every(validDay))
    throw new Error("Invalid reconciliation calendar or owner");
  const issues: string[] = [];
  function index<T extends Transfer>(source: string, rows: readonly T[]) {
    const byId = new Map<string, T>();
    for (const r of rows) {
      if (!paymentId(r.id)) {
        issues.push(`${source} invalid id`);
        continue;
      }
      if (byId.has(r.id)) issues.push(`${source} duplicate ${r.id}`);
      if (
        r.currency !== "PLN" ||
        r.settlementDay !== s.day ||
        !Number.isSafeInteger(r.amount)
      )
        issues.push(`${source} invalid ${r.id}`);
      byId.set(r.id, r);
    }
    return byId;
  }
  function compare<T extends Transfer>(
    name: string,
    reference: Map<string, T>,
    other: Map<string, T>,
    same: (a: T, b: T) => boolean,
  ) {
    for (const [id, a] of reference) {
      const b = other.get(id);
      if (!b) issues.push(`${name} missing ${id}`);
      else if (!same(a, b)) issues.push(`${name} mismatch ${id}`);
    }
    for (const id of other.keys())
      if (!reference.has(id)) issues.push(`${name} unexpected ${id}`);
  }
  const ledger = index("ledger", s.ledger);
  compare(
    "provider",
    ledger,
    index("provider", s.provider),
    (a, b) =>
      sameTransfer(a, b) &&
      a.kind === b.kind &&
      a.bucket === b.bucket &&
      a.operationDay === b.operationDay,
  );
  const withdrawals = new Map<string, Transfer>();
  const integer = (n: number) => (Number.isSafeInteger(n) ? BigInt(n) : 0n);
  const balance = {
    available: integer(s.opening.available),
    pending: integer(s.opening.pending),
  };
  for (const row of ledger.values()) {
    const { kind, bucket, operationDay, id } = row;
    const amount = integer(row.amount);
    if (
      !validDay(operationDay) ||
      operationDay > s.day ||
      (bucket !== "available" && bucket !== "pending") ||
      amount === 0n ||
      (kind !== "adjustment" && amount < 0n) ||
      ((kind === "payout" || kind === "release") && bucket !== "available")
    ) {
      issues.push(`invalid movement ${id}`);
      continue;
    }
    switch (kind) {
      case "adjustment":
      case "capture":
        balance[bucket] += amount;
        break;
      case "release":
        balance.pending -= amount;
        balance.available += amount;
        break;
      case "payout":
        withdrawals.set(id, row);
        balance.available -= amount;
        break;
      case "refund":
      case "fee":
      case "dispute":
        balance[bucket] -= amount;
        break;
      default:
        issues.push(`unknown movement ${id}`);
    }
  }
  compare("payouts", withdrawals, index("payouts", s.payouts), sameTransfer);
  compare("bank", withdrawals, index("bank", s.bank), sameTransfer);
  const expected = {
    available: Number(balance.available),
    pending: Number(balance.pending),
  };
  for (const bucket of ["available", "pending"] as const) {
    if (
      !Number.isSafeInteger(s.opening[bucket]) ||
      !Number.isSafeInteger(s.closing[bucket]) ||
      expected[bucket] !== s.closing[bucket]
    )
      issues.push(`balance ${bucket}`);
  }
  const ok = issues.length === 0;
  return {
    ok,
    issues,
    expected,
    alert: ok
      ? null
      : { team: "finance", owner: s.owner, dueDay: deadline(s.day, holidays) },
  };
}
