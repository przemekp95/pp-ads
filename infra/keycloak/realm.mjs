import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const password = () => randomBytes(32).toString("hex");
const secret = password();
const roles = ["author", "reviewer"];
const credentials = { SSO_PROBE_SECRET: secret };
const users = [
  ["author", "author", "pp-solutions"],
  ["reviewer", "reviewer", "pp-solutions"],
  ["probe", "author", "pp-solutions"],
  ["external", "author", "other-company"],
].map(([username, role, tenant]) => {
  const value = password();
  credentials[`SSO_${username.toUpperCase()}_PASSWORD`] = value;
  return {
    username,
    firstName: "Test",
    lastName: username,
    email: `${username}@example.invalid`,
    enabled: true,
    emailVerified: true,
    attributes: { tenant: [tenant] },
    credentials: [{ type: "password", value, temporary: false }],
    realmRoles: [role],
  };
});
const origin = "http://127.0.0.1:4317";
const realm = {
  realm: "pp-ads",
  enabled: true,
  sslRequired: "none",
  accessTokenLifespan: 60,
  roles: { realm: roles.map((name) => ({ name })) },
  users: [
    ...users,
    {
      username: "service-account-probe-admin",
      enabled: true,
      serviceAccountClientId: "probe-admin",
      clientRoles: { "realm-management": ["manage-users"] },
    },
  ],
  clients: [
    {
      clientId: "probe-admin",
      enabled: true,
      secret,
      serviceAccountsEnabled: true,
      standardFlowEnabled: false,
      directAccessGrantsEnabled: false,
    },
    {
      clientId: "pp-panel",
      publicClient: true,
      enabled: true,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      redirectUris: [`${origin}/auth/callback`],
      webOrigins: [origin],
      attributes: {
        "pkce.code.challenge.method": "S256",
        "post.logout.redirect.uris": `${origin}/`,
      },
      protocolMappers: [
        {
          name: "tenant",
          protocol: "openid-connect",
          protocolMapper: "oidc-usermodel-attribute-mapper",
          config: {
            "claim.name": "tenant_id",
            "user.attribute": "tenant",
            "jsonType.label": "String",
            "access.token.claim": "true",
          },
        },
        {
          name: "api",
          protocol: "openid-connect",
          protocolMapper: "oidc-audience-mapper",
          config: {
            "included.custom.audience": "pp-ads",
            "access.token.claim": "true",
          },
        },
      ],
    },
  ],
};
writeFileSync(
  ".local/sso.env",
  Object.entries(credentials)
    .map(([k, v]) => `${k}=${v}\n`)
    .join(""),
  { mode: 0o600 },
);
writeFileSync(".local/pp-ads-realm.json", JSON.stringify(realm), {
  mode: 0o600,
});
