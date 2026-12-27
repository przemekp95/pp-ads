import { loginPanel, logoutPanel } from "./sso-login.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { chromium } from "playwright";

const issuer = "http://127.0.0.1:18080/realms/pp-ads";
const oidc = `${issuer}/protocol/openid-connect/`;
const discovery = await fetch(`${issuer}/.well-known/openid-configuration`);
assert.equal((await discovery.json()).issuer, issuer);
const credentials = parseEnv(readFileSync(".local/sso.env", "utf8"));
const client_id = "pp-panel";
const redirect_uri = "http://127.0.0.1:4317/auth/callback";
const token = (params) =>
  fetch(`${oidc}token`, {
    method: "POST",
    body: new URLSearchParams(params),
    redirect: "error",
  });
const admin = await token({
  grant_type: "client_credentials",
  client_id: "probe-admin",
  client_secret: credentials.SSO_PROBE_SECRET,
});
assert.equal(admin.status, 200);
const authorization = `Bearer ${(await admin.json()).access_token}`;
async function manage(path, method = "GET", roles) {
  const res = await fetch(
    `http://127.0.0.1:18080/admin/realms/pp-ads/${path}`,
    {
      method,
      headers: { authorization, "Content-Type": "application/json" },
      body: JSON.stringify(roles),
      redirect: "error",
    },
  );
  assert.equal(res.status, method === "GET" ? 200 : 204, path);
  if (method === "GET") return res.json();
}
const [user] = await manage("users?username=probe&exact=true");
assert.equal(user.username, "probe");
const mapping = `users/${user.id}/role-mappings/realm`;
const role = (await manage(`${mapping}/available`))
  .concat(await manage(mapping))
  .find((r) => r.name === "author");
assert.ok(role);
const random = () => randomBytes(32).toString("base64url");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  page.setDefaultTimeout(10000);
  await page.route(`${redirect_uri}?**`, (route) =>
    route.fulfill({ body: "callback", contentType: "text/plain" }),
  );
  async function authorize(prompt, username = "probe") {
    const code_verifier = random(),
      state = random();
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: "code",
      scope: "openid",
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256")
        .update(code_verifier)
        .digest("base64url"),
    });
    if (prompt) params.set("prompt", prompt);
    const callback = page.waitForRequest((r) =>
      r.url().startsWith(redirect_uri + "?"),
    );
    await page.goto(`${oidc}auth?${params}`);
    if (!prompt) {
      await page.locator("#username").fill(username);
      await page
        .locator("#password")
        .fill(credentials[`SSO_${username.toUpperCase()}_PASSWORD`]);
      await page.locator("#kc-login").click();
    }
    const result = new URL((await callback).url()).searchParams;
    assert.ok(result.get("state") === state, "Unexpected OIDC state");
    if (result.has("error")) return result.get("error");
    const res = await token({
      grant_type: "authorization_code",
      code: result.get("code"),
      client_id,
      redirect_uri,
      code_verifier,
    });
    assert.equal(res.status, 200);
    const tokens = await res.json();
    const claims = JSON.parse(
      Buffer.from(tokens.access_token.split(".")[1], "base64url"),
    );
    assert.equal(
      claims.tenant_id,
      username === "external" ? "other-company" : "pp-solutions",
    );
    assert.equal(claims.azp, client_id);
    assert.equal(claims.typ, "Bearer");
    assert.ok(claims.sub);
    assert.ok([claims.aud].flat().includes("pp-ads"));
    return { ...tokens, roles: claims.realm_access?.roles ?? [] };
  }
  async function checkApi(token, status) {
    const response = await fetch(
      "http://127.0.0.1:4317/api/v1/campaigns?limit=1",
      { headers: { Authorization: "Bearer " + token } },
    );
    assert.equal(response.status, status);
    await response.body?.cancel();
  }
  const panel = await browser.newPage();
  panel.setDefaultTimeout(10000);
  const origin = new URL(redirect_uri).origin;
  async function probePanel(expectedStatus) {
    await loginPanel(
      panel,
      origin,
      "probe",
      credentials.SSO_PROBE_PASSWORD,
      expectedStatus,
    );
    await logoutPanel(panel, origin);
  }
  await manage(mapping, "POST", [role]);
  await probePanel(200);
  const initial = await authorize();
  assert.ok(initial.roles.includes("author"));
  assert.ok(!initial.roles.includes("reviewer"));
  await checkApi(initial.access_token, 200);
  await manage(mapping, "DELETE", [role]);
  const revoked = await authorize("none");
  assert.ok(!revoked.roles.includes("author"));
  await checkApi(revoked.access_token, 403);
  await checkApi(initial.access_token, 200);
  await probePanel(403);
  await page.goto(
    `${oidc}logout?${new URLSearchParams({ id_token_hint: revoked.id_token })}`,
  );
  assert.equal(await authorize("none"), "login_required");
  const external = await authorize(undefined, "external");
  assert.ok(external.roles.includes("author"));
  assert.ok(!external.roles.includes("reviewer"));
  await checkApi(external.access_token, 403);
  console.log(
    "Keycloak PKCE, SSO, API and panel role removal, logout and external author denial OK",
  );
} finally {
  await browser.close();
  await manage(mapping, "POST", [role]);
}
