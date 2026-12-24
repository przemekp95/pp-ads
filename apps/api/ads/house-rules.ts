import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Fields, House } from "../../../packages/contracts/house.js";

export type Actor = "author" | "reviewer";
export function identity(
  header: string | undefined,
  env: Record<string, string | undefined>,
): Actor {
  const a = env.AUTHOR_TOKEN,
    b = env.REVIEWER_TOKEN;
  if (
    a &&
    b &&
    a !== b &&
    [a, b].every((t) => /^[a-f0-9]{64}$/.test(t)) &&
    header &&
    /^Bearer [a-f0-9]{64}$/.test(header)
  ) {
    const token = Buffer.from(header.slice(7));
    if (timingSafeEqual(token, Buffer.from(a))) return "author";
    if (timingSafeEqual(token, Buffer.from(b))) return "reviewer";
  }
  throw new UnauthorizedException();
}
export function page(offset = "0", limit = "20") {
  if (
    typeof offset !== "string" ||
    typeof limit !== "string" ||
    !/^\d{1,6}$/.test(offset) ||
    !/^\d{1,2}$/.test(limit) ||
    +limit < 1 ||
    +limit > 50
  )
    throw new BadRequestException();
  return [+offset, +limit] as const;
}
export function version(tag?: string) {
  if (!tag || !/^"[1-9]\d{0,8}"$/.test(tag)) throw new BadRequestException();
  return Number(tag.slice(1, -1));
}
function valid(value: unknown): asserts value {
  if (!value) throw new BadRequestException("Niepoprawne pola kampanii");
}
export function fields(input: unknown): Fields {
  valid(
    input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      Object.keys(input).length === 14,
  );
  const f = input as Fields;
  for (const v of [
    f.name,
    f.publisher,
    f.placement,
    f.category,
    f.content,
    f.url,
  ])
    valid(typeof v === "string" && v.trim() && v.length <= 80);
  for (const d of [f.start, f.end])
    valid(
      typeof d === "string" &&
        Number.isFinite(Date.parse(d)) &&
        new Date(d).toISOString() === d &&
        d.length === 24,
    );
  valid(f.start < f.end && (f.pace === "even" || f.pace === "fast"));
  for (const n of [f.priority, f.cpm, f.budget, f.daily, f.cap])
    valid(Number.isSafeInteger(n) && n > 0);
  valid(
    f.priority <= 100 &&
      f.cpm <= 1e6 &&
      f.cap <= 100 &&
      f.budget <= 1e10 &&
      f.daily <= f.budget &&
      f.daily >= f.cpm * 10,
  );
  valid(/^https:\/\/pp\.example\/[^\s]*$/.test(f.url));
  return f;
}
export function advance(
  current: House,
  action: string,
  actor: Actor,
  input?: unknown,
  principalId: string = actor,
): House {
  const { status, author } = current;
  if (
    action === "approve"
      ? actor !== "reviewer" || principalId === author
      : actor !== "author" || principalId !== author
  )
    throw new ForbiddenException();
  const next = {
    ...current,
    actor: principalId,
    version: current.version + 1,
    updated: new Date().toISOString(),
  };
  if (status === "paused" && action === "edit")
    return { ...next, ...fields(input), status: "draft" };
  if (status === "draft") {
    if (action === "edit") return { ...next, ...fields(input) };
    if (action === "spot") return { ...next, spot: randomUUID() };
    if (action === "approve" && current.spot)
      return { ...next, status: "approved" };
  }
  if (
    action === "start" &&
    (status === "approved" || status === "paused") &&
    current.end > next.updated
  )
    return { ...next, status: "running" };
  if (action === "pause" && status === "running")
    return { ...next, status: "paused" };
  if (action === "end" && status !== "draft" && status !== "ended")
    return { ...next, status: "ended" };
  throw new ConflictException("Niedozwolony stan kampanii");
}
