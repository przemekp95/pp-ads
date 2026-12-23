import { randomBytes } from "node:crypto";

// Local, single-process rendezvous. IdP state and panel cookie are different secrets.
const token = () => randomBytes(32).toString("hex");
export function flows() {
  const waiting = new Map(),
    ready = new Map();
  function purge() {
    for (const store of [waiting, ready]) {
      for (const [key, record] of store)
        if (record.until <= Date.now()) store.delete(key);
    }
  }
  return {
    begin() {
      purge();
      if (waiting.size + ready.size >= 64)
        throw Error("login capacity exceeded");
      const state = token(),
        cookie = token();
      waiting.set(state, { cookie, until: Date.now() + 60000 });
      return { state, cookie };
    },
    async complete(state, verify) {
      purge();
      const request = waiting.get(state);
      waiting.delete(state);
      if (!request) throw Error("unexpected callback");
      const grant = await verify();
      if (!grant || Date.now() >= request.until)
        throw Error("invalid callback");
      const returned = token();
      ready.set(request.cookie, { grant, returned, until: Date.now() + 10000 });
      return returned;
    },
    take(cookie, returned) {
      purge();
      const record = ready.get(cookie);
      ready.delete(cookie);
      if (!record || record.returned !== returned) throw Error("invalid login");
      return record.grant;
    },
  };
}
