import { ConflictException } from "@nestjs/common";
interface Transaction {
  claim(): Promise<"new" | "duplicate" | "conflict">;
  advance(): Promise<boolean>;
  publish(): Promise<void>;
  markStale(): Promise<void>;
  commit(): Promise<void>;
}
export async function applyHook(store: Transaction) {
  const state = await store.claim();
  if (state === "conflict") throw new ConflictException();
  if (state === "duplicate") return state;
  const advanced = await store.advance();
  if (advanced) await store.publish();
  else await store.markStale();
  await store.commit();
  return advanced ? "applied" : "stale";
}

import type db from "oracledb";
import type { Notification } from "./webhook-auth.js";

function uniqueViolation(error: unknown) {
  return error instanceof Error && "errorNum" in error && error.errorNum === 1;
}

export function oracleHook(
  c: db.Connection,
  source: string,
  event: Notification,
  hash: string,
): Transaction {
  const key = { src: source, eid: event.id };
  const target = { src: source, rid: event.resource, ver: event.version };
  const message = { ...key, ...target };
  return {
    async claim() {
      try {
        await c.execute(
          "insert into hook_inbox(source_id,event_id,resource_id,resource_version,body_hash,outcome) values(:src,:eid,:rid,:ver,:digest,'applied')",
          { ...message, digest: hash },
        );
        return "new";
      } catch (error) {
        if (!uniqueViolation(error)) throw error;
        const previous = await c.execute<[string]>(
          "select body_hash from hook_inbox where source_id=:src and event_id=:eid",
          key,
        );
        return previous.rows?.[0]?.[0] === hash ? "duplicate" : "conflict";
      }
    },
    async advance() {
      // An insert racing the first writer waits for its commit. Re-evaluate the
      // monotonic predicate in a new statement against the now-visible version.
      try {
        await c.execute(
          "insert into hook_resource(source_id,resource_id,resource_version) values(:src,:rid,:ver)",
          target,
        );
        return true;
      } catch (error) {
        if (!uniqueViolation(error)) throw error;
        const result = await c.execute(
          "update hook_resource set resource_version=:ver where source_id=:src and resource_id=:rid and resource_version<:ver",
          target,
        );
        return result.rowsAffected === 1;
      }
    },
    async publish() {
      await c.execute(
        "insert into hook_outbox(source_id,event_id,resource_id,resource_version) values(:src,:eid,:rid,:ver)",
        message,
      );
    },
    async markStale() {
      await c.execute(
        "update hook_inbox set outcome='stale' where source_id=:src and event_id=:eid",
        key,
      );
    },
    commit: () => c.commit(),
  };
}
