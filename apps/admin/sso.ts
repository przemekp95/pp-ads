import Keycloak from "keycloak-js";
const client = new Keycloak({
  url: "http://127.0.0.1:18080",
  realm: "pp-ads",
  clientId: "pp-panel",
});
const provider = document.querySelector<HTMLMetaElement>(
  'meta[name="pp-login"]',
)?.content;
export const loginProvider =
  provider === "CAS" || provider === "SAML" ? provider : "Keycloak";
let federated = false;
async function session(action: string, returned?: string) {
  return fetch("/api/v1/federation/" + action, {
    headers: returned ? { "X-PP-Callback": returned } : {},
    method: action === "session" ? "GET" : "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
}
const callback = location.origin + "/auth/callback";
let ready: Promise<boolean> | undefined;
function init() {
  ready ??= client.init({
    pkceMethod: "S256",
    flow: "standard",
    checkLoginIframe: false,
    redirectUri: callback,
  });
  return ready;
}
export async function login() {
  if (loginProvider !== "Keycloak") {
    const response = await session("start");
    if (!response.ok) throw Error();
    const target = new URL((await response.json()).url);
    if (
      target.hostname !== "127.0.0.1" ||
      !["https:", "http:"].includes(target.protocol)
    )
      throw Error();
    location.assign(target.href);
    return;
  }
  await init();
  await client.login({ redirectUri: callback });
}
export async function finish() {
  if (loginProvider !== "Keycloak") {
    const completing = /^#federation=([a-f0-9]{64})$/.exec(location.hash);
    if (completing) history.replaceState(null, "", "/#campaigns");
    try {
      if (completing && !(await session("finish", completing[1])).ok) return;
      federated = (await session("session")).ok;
    } catch {
      federated = false;
    }
    return;
  }
  if (location.pathname !== "/auth/callback") return;
  try {
    if (!(await init())) throw Error();
  } catch {
    client.clearToken();
  } finally {
    history.replaceState(null, "", "/#campaigns");
  }
}
export async function logout() {
  if (federated) {
    const response = await session("logout");
    if (!response.ok && response.status !== 401) throw Error();
    federated = false;
    location.reload();
    return;
  }
  await client.logout({ redirectUri: location.origin + "/" });
}
export function active() {
  return federated || client.authenticated === true;
}
export async function access() {
  if (federated) return "pp-session";
  await client.updateToken(10);
  if (!client.token) throw Error();
  return client.token;
}
