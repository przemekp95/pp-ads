import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import {
  createRemoteJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  jwtVerify,
  SignJWT,
} from "jose";
import { companyFixture } from "../apps/api/c1/company.js";

const now = 1800000000;
const client = "panel-synthetic";
const login = {
  sub: "user-a",
  tenant_id: "company-a",
  groups: ["author"],
  nonce: "synthetic-single-use",
  amr: ["pwd", "otp"],
  iat: now - 5,
  exp: now + 60,
};

test("local Okta-style OIDC ID-token contract", async (t) => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: "local",
    alg: "RS256",
    use: "sig",
  };
  let hits = 0;
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/oauth2/default/v1/keys")
      return res.writeHead(404).end();
    hits++;
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ keys: [jwk] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const issuer = `http://127.0.0.1:${addr.port}/oauth2/default`;
  const keys = createRemoteJWKSet(new URL(`${issuer}/v1/keys`), {
    timeoutDuration: 2000,
  });
  const issue = (patch: JWTPayload = {}, key = privateKey, kid = "local") =>
    new SignJWT({ ...login, iss: issuer, aud: client, ...patch })
      .setProtectedHeader({ alg: "RS256", kid: kid || undefined })
      .sign(key);
  const verify = async (token: string) => {
    const { payload, protectedHeader } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer,
      audience: client,
      requiredClaims: ["sub", "iat", "exp"],
      currentDate: new Date(now * 1000),
      maxTokenAge: 120,
    });
    if (!protectedHeader.kid) throw Error("Missing signing key ID");
    return payload;
  };

  await t.test("reject wrong signing key and unknown kid", async () => {
    const other = await generateKeyPair("RS256");
    await assert.rejects(verify(await issue({}, other.privateKey)), {
      code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
    });
    await assert.rejects(verify(await issue({}, privateKey, "unknown")), {
      code: "ERR_JWKS_NO_MATCHING_KEY",
    });
  });
  // Single pending synthetic login. Only verified claims can consume its nonce.
  let pending: string | undefined = login.nonce;
  const accept = async (token: string) => {
    const p = await verify(token);
    if (
      !pending ||
      p.aud !== client ||
      (p.azp !== undefined && p.azp !== client) ||
      p.nonce !== pending ||
      p.sub !== login.sub ||
      p.tenant_id !== login.tenant_id ||
      !Array.isArray(p.groups) ||
      p.groups.length !== 1 ||
      p.groups[0] !== "author" ||
      !Array.isArray(p.amr) ||
      !p.amr.every(
        (factor) => typeof factor === "string" && factor.length > 0,
      ) ||
      !p.amr.includes("pwd") ||
      !p.amr.includes("otp")
    )
      throw Error("Rejected synthetic login");
    pending = undefined;
    return p.sub;
  };
  const cases: Record<string, JWTPayload> = {
    issuer: { iss: `${issuer}/other` },
    "wrong authorized party": { azp: "other" },
    "malformed MFA list": { amr: ["pwd", "otp", 42] },
    "wrong client": { aud: "other" },
    "ambiguous audience": { aud: [client, "other"] },
    "expiry boundary": { exp: now },
    "future issuance": { iat: now + 1 },
    stale: { iat: now - 121 },
    nonce: { nonce: "unrelated" },
    "no MFA": { amr: ["pwd"] },
    "invalid factors": { amr: "pwd otp" },
    "foreign tenant": { tenant_id: "company-b" },
    "wrong subject": { sub: "user-b" },
    "role denied": { groups: ["reviewer"] },
    "ambiguous roles": { groups: ["author", "reviewer"] },
    "access token audience": { aud: "api://pp-ads" },
  };
  for (const [name, patch] of Object.entries(cases))
    await t.test(name, async () => {
      assert.equal(pending, login.nonce);
      await assert.rejects(accept(await issue(patch)));
    });
  await t.test(
    "require explicit signing key ID even when only one key exists",
    async () => {
      await assert.rejects(verify(await issue({}, privateKey, "")));
    },
  );
  await t.test("accept once despite concurrent delivery", async () => {
    const token = await issue({ azp: client });
    const outcomes = await Promise.allSettled([accept(token), accept(token)]);
    assert.deepEqual(
      outcomes.filter((r) => r.status === "fulfilled"),
      [{ status: "fulfilled", value: login.sub }],
    );
    assert.ok(hits > 0);
    // The local invitation, not an OIDC group, grants the fixture role.
    const accepted = outcomes.find((r) => r.status === "fulfilled");
    assert.ok(accepted?.status === "fulfilled");
    const a = companyFixture(login.tenant_id);
    const d = a.directory;
    const invitation = d.invite(a.owner, login.sub, "reader");
    const session = d.accept(invitation, accepted.value);
    assert.equal(d.authorize(session, "read").tenant, login.tenant_id);
    assert.throws(() => d.authorize(session, "campaign"));
    d.logout(session);
    assert.throws(() => d.authorize(session, "read"));
    await assert.rejects(accept(token));
    d.remove(a.owner, accepted.value);
    assert.throws(() => d.accept(invitation, accepted.value));
  });

  await t.test(
    "remove a live member independently of logout and nonce replay",
    async () => {
      const a = companyFixture(login.tenant_id);
      const d = a.directory;
      pending = "independent-removal";
      const sub = await accept(await issue({ nonce: pending }));
      const invitation = d.invite(a.owner, sub, "reader");
      const session = d.accept(invitation, sub);
      assert.equal(d.authorize(session, "read").tenant, login.tenant_id);
      d.remove(a.owner, sub);
      assert.throws(() => d.authorize(session, "read"), /Access denied/);
      pending = "new-login-after-removal";
      const verified = await accept(await issue({ nonce: pending }));
      assert.throws(() => d.accept(invitation, verified), /Access denied/);
      const renewed = d.accept(d.invite(a.owner, verified, "reader"), verified);
      assert.equal(d.authorize(renewed, "read").tenant, login.tenant_id);
      assert.throws(() => d.authorize(session, "read"), /Access denied/);
    },
  );
});
