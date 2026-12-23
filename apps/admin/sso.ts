import Keycloak from "keycloak-js";
const client = new Keycloak({
  url: "http://127.0.0.1:18080",
  realm: "pp-ads",
  clientId: "pp-panel",
});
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
  await init();
  await client.login({ redirectUri: callback });
}
export async function finish() {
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
  await client.logout({ redirectUri: location.origin + "/" });
}
export function active() {
  return client.authenticated === true;
}
export async function access() {
  await client.updateToken(10);
  if (!client.token) throw Error();
  return client.token;
}
