import { timingSafeEqual } from "node:crypto";
import { UnauthorizedException, ForbiddenException } from "@nestjs/common";
import db from "oracledb";
import { localOracle } from "../../../packages/contracts/local-oracle.js";
const roles = ["admin", "operator", "editor", "tech", "legal"] as const;
export type MediaActor = (typeof roles)[number];
export function identify(header?: string): MediaActor {
  if (
    process.env.PP_PROFILE !== "local" ||
    !header ||
    !/^Bearer [a-f0-9]{64}$/.test(header)
  )
    throw new UnauthorizedException();
  const matches = roles.filter((role) => {
    const token = process.env[`MEDIA_${role.toUpperCase()}_TOKEN`];
    return (
      token &&
      /^[a-f0-9]{64}$/.test(token) &&
      timingSafeEqual(Buffer.from(header.slice(7)), Buffer.from(token))
    );
  });
  if (matches.length !== 1) throw new UnauthorizedException();
  return matches[0];
}
let mediaPool: Promise<db.Pool> | undefined;
export async function closeMediaPool() {
  await (await mediaPool)?.close(5);
  mediaPool = undefined;
}
export async function acquireMedia() {
  mediaPool ??= db
    .createPool({
      user: "PP_STREAM",
      password: process.env.STREAM_PASS,
      connectString: localOracle(process.env.PP_DB_CONNECT),
      poolAlias: "media_local",
      poolMin: 0,
      poolMax: 4,
      queueMax: 32,
      queueTimeout: 2000,
      poolTimeout: 5,
    })
    .catch((error) => {
      mediaPool = undefined;
      throw error;
    });
  return (await mediaPool).getConnection();
}
export async function mediaTx<T>(fn: (c: db.Connection) => Promise<T>) {
  const c = await acquireMedia();
  try {
    const result = await fn(c);
    await c.commit();
    return result;
  } finally {
    await c.close();
  }
}
export async function access(
  c: db.Connection,
  actor: MediaActor,
  lock = false,
) {
  if (actor === "admin") return 0;
  if (actor !== "operator") throw new ForbiddenException();
  const row = (
    await c.execute<[number, number]>(
      `select enabled,revision from media_role where principal='operator'${lock ? " for update wait 2" : ""}`,
    )
  ).rows?.[0];
  if (row?.[0] !== 1) throw new ForbiddenException();
  return row[1];
}
