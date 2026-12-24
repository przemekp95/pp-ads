import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { UnauthorizedException, BadRequestException } from "@nestjs/common";

export type Notification = { id: string; resource: string; version: number };
function identifier(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}
export function authenticate(
  source: string,
  { rawBody, headers }: { rawBody?: Buffer; headers: IncomingHttpHeaders },
  key: string | undefined,
  now: number,
): Notification {
  const time = headers["x-hook-time"],
    sig = headers["x-hook-signature"];
  if (
    (source !== "A" && source !== "B") ||
    !key ||
    Buffer.byteLength(key) < 32 ||
    !rawBody ||
    typeof time !== "string" ||
    !/^\d{1,10}$/.test(time) ||
    Math.abs(now - Number(time)) > 300 ||
    typeof sig !== "string" ||
    !/^([a-f0-9]{64})$/.test(sig)
  )
    throw new UnauthorizedException();
  const digest = createHmac("sha256", key)
    .update(`${source}.${time}.`)
    .update(rawBody)
    .digest();
  if (!timingSafeEqual(digest, Buffer.from(sig, "hex")))
    throw new UnauthorizedException();
  if (rawBody.length > 4096) throw new BadRequestException();
  let event: Notification;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new BadRequestException();
  }
  if (
    !event ||
    Object.keys(event).length !== 3 ||
    !identifier(event.id) ||
    !identifier(event.resource) ||
    !Number.isSafeInteger(event.version) ||
    event.version < 1
  )
    throw new BadRequestException();
  return event;
}
