import { createHmac, timingSafeEqual } from "node:crypto";
import type { BreakContext, Signed } from "./break.js";

const claims: (keyof BreakContext)[] = [
  "publisher",
  "session",
  "occurrence",
  "content",
  "category",
  "placement",
  "maxSeconds",
  "codecs",
  "scope",
  "rights",
  "expires",
];
function mac(context: BreakContext, key?: string) {
  if (!key || !/^[a-f0-9]{64}$/.test(key))
    throw Error("Missing local issuer key");
  if (
    !context ||
    Object.keys(context).length !== claims.length ||
    claims.some((k) => !Object.hasOwn(context, k))
  )
    throw Error("Invalid claims");
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update("PP-ADS-v1\n")
    .update(JSON.stringify(claims.map((k) => context[k])))
    .digest();
}
export function sign(context: BreakContext, key?: string): Signed {
  return { context, signature: mac(context, key).toString("hex") };
}
export function verify(signed: Signed, key: string | undefined, now: number) {
  const { context, signature } = signed;
  const uuid =
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if (
    Object.keys(signed).length !== 2 ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(mac(context, key), Buffer.from(signature, "hex")) ||
    context.publisher !== "PP Stream" ||
    !Number.isSafeInteger(context.expires) ||
    context.expires <= now ||
    context.expires > now + 60000 ||
    !uuid.test(context.session) ||
    !uuid.test(context.occurrence) ||
    !Array.isArray(context.codecs) ||
    !context.codecs.every((c) => typeof c === "string") ||
    !Number.isSafeInteger(context.maxSeconds) ||
    typeof context.rights !== "boolean" ||
    !["session", "none"].includes(context.scope) ||
    ![context.content, context.category, context.placement].every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 80,
    )
  )
    throw Error("Invalid playback context");
  return context;
}
