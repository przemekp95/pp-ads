export type Settings = { budget: number; cpm: number; cap: number };
export type Decision =
  { reason: string; xml?: never } | { xml: string; reason?: never };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid object");
  return value as Record<string, unknown>;
}
function positive(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw Error("Invalid quantity");
  return value;
}
export function campaign(value: unknown): Settings {
  const { budget, cpm, cap } = object(value);
  return { budget: positive(budget), cpm: positive(cpm), cap: positive(cap) };
}
export function decision(value: unknown): Decision {
  const { xml, reason } = object(value);
  if (typeof xml === "string" && xml && reason === undefined) return { xml };
  if (typeof reason === "string" && reason && xml === undefined)
    return { reason };
  throw Error("Invalid decision");
}
export function impressionUrl(value: unknown, origin: string) {
  const prefix = origin + "/api/impression/";
  if (
    typeof value !== "string" ||
    !value.startsWith(prefix) ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(
      value.slice(prefix.length),
    )
  )
    throw Error("Invalid reservation");
  return value;
}
export function film(value: unknown) {
  const { id, title } = object(value);
  if (typeof id !== "string" || !id || typeof title !== "string" || !title)
    throw Error("Invalid film");
  return { id, title };
}
