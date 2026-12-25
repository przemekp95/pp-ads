import { createHash } from "node:crypto";
// Restricted to fresh synthetic fixtures with immutable child heads.
export function poolIndex(session: string, size = 8) {
  if (![8, 16, 32].includes(size)) throw new RangeError("Invalid fixture size");
  return createHash("sha256").update(session).digest()[0] % size;
}
export function localPool(session: string | undefined) {
  return process.env.PP_PROFILE === "local" &&
    process.env.PP_PROOF === "1" &&
    process.env.PP_POOL_TEST === "1"
    ? poolIndex(session ?? "", Number(process.env.PP_POOL_COUNT ?? 8))
    : undefined;
}
