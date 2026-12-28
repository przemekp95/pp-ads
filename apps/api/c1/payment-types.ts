export type PayOrder = { orderId: string; tenant: string; amount: number };
export type Payment = PayOrder & {
  currency: string;
  transactionId: string;
  account: string;
  mode: string;
  provider: string;
  status: "paid" | "pending" | "failed";
};
export type Notice = { eventId: string; transactionId: string };
export function paymentId(value: unknown): value is string {
  return (
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
  );
}
