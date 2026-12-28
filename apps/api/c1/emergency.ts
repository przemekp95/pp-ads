import { randomUUID } from "node:crypto";
import type { CompanyDirectory, Session } from "./company.js";

type Operation = "request" | "approve" | "execute" | "revoke";
type Entry = Readonly<{
  incident: string;
  tenant: string;
  target: string;
  epoch: number;
  at: number | null;
  expires: number | null;
  actor: string | null;
  action: Operation | "expire";
  allowed: boolean;
}>;
const deny = (): never => {
  throw Error("Emergency access denied");
};

// Trusted server binds the affected membership. No participant receives the
// target session, a replacement role or a generic privileged callback.
export function emergencyRemoval(
  directory: CompanyDirectory,
  target: Session,
  clock = Date.now,
) {
  const selected = directory.authorize(target, "read");
  if (!["reader", "campaign", "finance"].includes(selected.role)) deny();
  const incident = randomUUID();
  const history: Entry[] = [];
  let operator: Session | undefined, approval: Session | undefined;
  let expires: number | null = null,
    last = 0,
    closed = false;
  function record(
    action: Entry["action"],
    actor: string | null,
    at: number | null,
    allowed: boolean,
  ) {
    history.push(
      Object.freeze({
        incident,
        tenant: selected.tenant,
        target: selected.user,
        epoch: selected.epoch,
        action,
        actor,
        at,
        expires,
        allowed,
      }),
    );
  }
  function owner(session: Session) {
    const actor = directory.authorize(session, "owner");
    if (actor.tenant !== selected.tenant) deny();
    return actor;
  }
  function act(action: Operation, session: Session) {
    const ms = clock();
    const at = Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
    let actor: string | null = null;
    try {
      const principal = directory.authorize(session, "read");
      if (principal.tenant !== selected.tenant) deny();
      actor = principal.user;
      if (closed) deny();
      directory.authorize(
        session,
        action === "approve" || action === "revoke" ? "owner" : "operator",
      );
      if (at === null || at < last || (expires !== null && at >= expires)) {
        closed = true;
        record("expire", "system", at, true);
        return deny();
      }
      last = at;
      if (action === "revoke") {
        if (!operator) deny();
        closed = true;
      } else {
        if (directory.authorize(target, "read") !== selected) deny();
        if (action === "request") {
          if (operator || !Number.isSafeInteger(at + 300000)) deny();
          operator = session;
          expires = at + 300000;
        } else if (action === "approve") {
          if (
            !operator ||
            approval ||
            directory.authorize(operator, "operator").user === actor
          )
            return deny();
          approval = session;
        } else {
          if (operator !== session || !approval) return deny();
          closed = true;
          owner(approval);
          directory.remove(approval, selected.user);
        }
      }
    } catch {
      record(action, actor, at, false);
      return deny();
    }
    record(action, actor, at, true);
    if (action === "execute") record("revoke", "system", at, true);
  }
  return Object.freeze({
    request: (session: Session) => act("request", session),
    approve: (session: Session) => act("approve", session),
    revoke: (session: Session) => act("revoke", session),
    execute: (session: Session) => act("execute", session),
    audit(session: Session) {
      owner(session);
      return Object.freeze([...history]);
    },
  });
}
