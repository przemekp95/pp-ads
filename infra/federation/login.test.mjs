import { provePanel } from "./panel-proof.mjs";
import { chromium } from "playwright";
import { createServer } from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { idp } from "./idp.mjs";
import { provider, member } from "./sp.mjs";
test("Keycloak signed SAML POST proof", async (t) => {
  let message;
  const server = createServer(async (req, res) => {
    if (req.url !== "/acs" || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 65536) {
        res.writeHead(413).end();
        return;
      }
    }
    const params = new URLSearchParams(raw);
    const state = params.get("RelayState");
    if (state !== "proof") {
      return panel.callback(res, state, async () => {
        const sp = requests.get(state);
        requests.delete(state);
        const { profile } = await sp.validatePostResponseAsync({
          SAMLResponse: params.get("SAMLResponse"),
        });
        return {
          user: profile.nameID,
          tenant: profile.tenant,
          role: member(profile, callbackUrl, profile.tenant),
        };
      });
    }
    message = params.get("SAMLResponse");
    res.writeHead(200, { "content-type": "text/plain" }).end("received");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const callbackUrl = "http://127.0.0.1:" + server.address().port + "/acs";
  const info = await idp(t, callbackUrl);
  const browser = await chromium.launch();
  const requests = new Map();
  const panel = await provePanel(t, {
    issuer: info.realm,
    name: "SAML",
    submit: "#kc-login",
    login: async (state) => {
      const sp = provider({ ...info, callbackUrl });
      requests.set(state, sp);
      setTimeout(() => requests.delete(state), 60000).unref();
      return sp.getAuthorizeUrlAsync(state, undefined, {});
    },
  });
  t.after(() => browser.close());
  async function login(username, opts = {}) {
    const sp = provider({ ...info, callbackUrl, ...opts });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    message = null;
    try {
      await page.goto(await sp.getAuthorizeUrlAsync("proof", undefined, {}));
      await page.locator("#username").fill(username);
      await page.locator("#password").fill(info.password);
      await page.locator("#kc-login").click();
      await page.waitForURL(callbackUrl);
      if (!message) throw Error("missing POST");
      const signed = message;
      return async (tamper = false) => {
        let SAMLResponse = signed;
        if (tamper) {
          const xml = Buffer.from(signed, "base64").toString();
          const modified =
            tamper === "unsigned"
              ? xml.replace(
                  /<(?:\w+:)?Signature\b[^>]*>[\s\S]*?<\/(?:\w+:)?Signature>/g,
                  "",
                )
              : xml.replace("alice", "eve");
          assert.ok(xml !== modified, "fixture did not change");
          if (tamper === "unsigned")
            assert.ok(
              !/<(?:\w+:)?Signature\b/.test(modified),
              "fixture still signed",
            );
          SAMLResponse = Buffer.from(modified).toString("base64");
        }
        return (await sp.validatePostResponseAsync({ SAMLResponse })).profile;
      };
    } finally {
      await page.close();
    }
  }
  for (const [user, tenant, role] of [
    ["alice", "a", "author"],
    ["bob", "b", "reviewer"],
  ]) {
    const verify = await login(user);
    const profile = await verify();
    assert.equal(member(profile, callbackUrl, tenant), role);
    await panel.login(user, info.password);
    assert.throws(() =>
      member(profile, callbackUrl, tenant === "a" ? "b" : "a"),
    );
    await assert.rejects(verify(), /InResponseTo|replay/i);
    t.diagnostic(
      "signed " + role + " accepted, replay and other tenant denied",
    );
  }
  await assert.rejects((await login("alice"))(true), /signature/i);
  await assert.rejects((await login("alice"))("unsigned"), /signature/i);
  await assert.rejects(
    (await login("alice", { audience: "wrong" }))(),
    /audience mismatch/i,
  );
  await assert.rejects(
    (await login("alice", { expectedIssuer: "https://other.invalid" }))(),
    /Unknown SAML issuer/i,
  );
  const stale = await login("alice", { maxAssertionAgeMs: 1 });
  await wait(50);
  await assert.rejects(stale(), /expired|too old|not valid yet|confirmation/i);
});
