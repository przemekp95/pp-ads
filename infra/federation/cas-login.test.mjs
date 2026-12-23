import { provePanel } from "./panel-proof.mjs";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localCas, service, validate } from "./cas.mjs";

test("Apereo CAS issues and consumes service-bound tickets once", async (t) => {
  const ca = readFileSync("ca.pem");
  const panel = await provePanel(t);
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
    await panel({
      user: verified,
      tenant: user === "alice" ? "a" : "b",
      role: user === "alice" ? "author" : "reviewer",
    });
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
