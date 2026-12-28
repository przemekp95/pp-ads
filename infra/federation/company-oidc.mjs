import { randomBytes } from "node:crypto";
import { jwtVerify } from "jose";
import { flows } from "./sessions.mjs";

const deny = () => {
  throw Error("Access denied");
};
const audience = "pp-panel";
// Trusted local assembly only. The session comes from an accepted invitation,
// never from the browser. One instance per employee session, one pending login.
export function localOidc(
  directory,
  session,
  resources,
  publicKey,
  clock = Date.now,
) {
  if (publicKey?.type !== "public") deny();
  let pending;
  const handles = new WeakMap();
  function member() {
    const actor = directory.authorize(session, "read");
    if (!["reader", "campaign", "finance"].includes(actor.role)) deny();
    return actor;
  }
  function checkTime(exp) {
    const ms = clock();
    if (!Number.isSafeInteger(ms) || ms < 0 || ms >= exp * 1000) deny();
  }
  function active(handle) {
    const grant = handles.get(handle);
    if (!grant) deny();
    checkTime(grant.expires);
    member();
    return grant;
  }
  return {
    begin() {
      member();
      const flow = flows();
      const nonce = randomBytes(32).toString("hex");
      pending = { flow, nonce };
      return { ...flow.begin(), nonce };
    },
    async callback(state, idToken) {
      const attempt = pending;
      if (!attempt) deny();
      return attempt.flow.complete(state, async () => {
        try {
          const { payload: p } = await jwtVerify(idToken, publicKey, {
            algorithms: ["RS256"],
            issuer: "https://identity.example.invalid",
            audience,
            requiredClaims: ["sub", "iat", "exp", "nonce", "tenant_id"],
            currentDate: new Date(clock()),
            maxTokenAge: 60,
          });
          const actor = member();
          if (
            attempt !== pending ||
            p.nonce !== attempt.nonce ||
            p.aud !== audience ||
            (p.azp !== undefined && p.azp !== audience) ||
            p.sub !== actor.user ||
            p.tenant_id !== actor.tenant ||
            !Number.isSafeInteger(p.iat) ||
            !Number.isSafeInteger(p.exp) ||
            p.exp <= p.iat ||
            p.exp - p.iat > 60
          )
            deny();
          checkTime(p.exp);
          return p.exp;
        } catch {
          deny();
        }
      });
    },
    finish(cookie, returned) {
      if (!pending) deny();
      const expires = pending.flow.take(cookie, returned);
      pending = undefined;
      checkTime(expires);
      member();
      const handle = Object.freeze({});
      handles.set(handle, { expires, links: new Set() });
      return handle;
    },
    read(handle, id) {
      active(handle);
      return resources.read(session, id);
    },
    put(handle, id, bytes) {
      active(handle);
      resources.put(session, id, bytes);
    },
    enqueue(handle, id) {
      active(handle);
      resources.enqueue(session, id);
    },
    consume(handle, id) {
      active(handle);
      return resources.consume(session, id);
    },
    report(handle) {
      active(handle);
      return resources.report(session);
    },
    exportCsv(handle) {
      active(handle);
      return resources.exportCsv(session);
    },
    grant(handle, id) {
      const { links } = active(handle);
      const token = resources.grant(session, id);
      links.add(token);
      return token;
    },
    download(handle, token) {
      if (!active(handle).links.has(token)) deny();
      return resources.download(session, token);
    },
    logout(handle) {
      active(handle);
      pending = undefined;
      directory.logout(session);
    },
  };
}
