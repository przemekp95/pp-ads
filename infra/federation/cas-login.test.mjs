import { createServer } from "node:https";
import { provePanel } from "./panel-proof.mjs";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localCas, service, validate } from "./cas.mjs";

test("Apereo CAS issues and consumes service-bound tickets once", async (t) => {
  const ca = readFileSync("ca.pem");
  const issuer = "https://127.0.0.1:19443/cas";
  const targetFor = (state) => service + "?state=" + state;
  const panel = await provePanel(t, {
    issuer,
    name: "CAS",
    submit: 'button[type="submit"],input[type="submit"]',
    browser: {
      env: {
        ...process.env,
        HOME: process.cwd() + "/browser",
        XDG_CONFIG_HOME: process.cwd() + "/browser/.config",
      },
    },
    login: (state) =>
      issuer + "/login?" + new URLSearchParams({ service: targetFor(state) }),
  });
  const server = createServer(
    { key: readFileSync("test.key"), cert: readFileSync("test.pem") },
    async (req, res) => {
      if (
        req.headers.host !== "127.0.0.1:19444" ||
        req.method !== "GET" ||
        !req.url.startsWith("/callback?")
      )
        return res.writeHead(404).end();
      const params = new URL(req.url, service).searchParams;
      const state = params.get("state");
      await panel.callback(res, state, async () => {
        const user = await validate(ca, params.get("ticket"), targetFor(state));
        if (!user) throw Error();
        return {
          user,
          tenant: user === "alice" ? "a" : "b",
          role: user === "alice" ? "author" : "reviewer",
        };
      });
    },
  );
  await new Promise((r) => server.listen(19444, "127.0.0.1", r));
  t.after(() => server.close());
  async function login(username, target = service) {
    const password = process.env.CAS_AUTHN_ACCEPT_USERS.split(",")
      .find((s) => s.startsWith(username + "::"))
      .split("::")[1];
    const path = "login?" + new URLSearchParams({ service: target });
    const form = await localCas(ca, path);
    const execution = form.data.match(/name="execution" value="([^"]+)"/)?.[1];
    assert.ok(execution, "CAS login flow");
    const result = await localCas(
      ca,
      path,
      new URLSearchParams({
        execution,
        username,
        password,
        _eventId: "submit",
      }).toString(),
      form.cookie,
    );
    assert.ok(
      [302, 303].includes(result.status),
      "login status " + result.status,
    );
    const url = new URL(result.location);
    assert.ok(url.origin + url.pathname === target);
    const ticket = url.searchParams.get("ticket");
    assert.ok(ticket?.startsWith("ST-"));
    return ticket;
  }
  for (const user of ["alice", "bob"]) {
    const issued = performance.now();
    const ticket = await login(user);
    const verified = await validate(ca, ticket);
    assert.equal(verified, user);
    assert.equal(await validate(ca, ticket), null);
    assert.ok(
      performance.now() - issued < 3000,
      "replay check outside ticket TTL",
    );
    await panel.login(
      user,
      process.env.CAS_AUTHN_ACCEPT_USERS.split(",")
        .find((s) => s.startsWith(user + "::"))
        .split("::")[1],
    );
    t.diagnostic(user + " accepted once");
  }
  const expired = await login("bob");
  await wait(4200);
  assert.equal(await validate(ca, expired), null);
  t.diagnostic("expired ticket denied");
  const other = await login("alice", service.replace("callback", "other"));
  assert.equal(await validate(ca, other), null);
  assert.equal(await validate(ca, "ST-unknown"), null);
});
