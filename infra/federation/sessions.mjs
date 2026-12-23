import { randomBytes } from "node:crypto";

// Private to the local proof. No HTTP endpoint can issue a grant or assign a role.
export function sessions() {
  const pending = new Map(),
    active = new Map();
  const directory = new Map([
    ["alice", { user: "alice", tenant: "a", role: "author" }],
    ["bob", { user: "bob", tenant: "b", role: "reviewer" }],
  ]);
  function issue(store, actor, ttl) {
    const key = randomBytes(32).toString("hex");
    store.set(key, { actor, expires: Date.now() + ttl });
    return key;
  }
  function current(store, key) {
    const item = store.get(key);
    if (
      item &&
      Date.now() < item.expires &&
      directory.get(item.actor.user) === item.actor
    )
      return item.actor;
    store.delete(key);
  }
  return {
    grant({ user, tenant, role }) {
      const actor = directory.get(user);
      if (!actor || tenant !== actor.tenant || role !== actor.role)
        throw Error("membership denied");
      return issue(pending, Object.freeze(actor), 10000);
    },
    open(code) {
      const actor = current(pending, code);
      pending.delete(code);
      if (actor) return issue(active, actor, 60000);
    },
    read: (key) => current(active, key),
    close: (key) => active.delete(key),
    revoke: (user) => directory.delete(user),
  };
}
