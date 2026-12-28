import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompanyDirectory } from "../apps/api/c1/company.ts";
import { CompanyResources } from "../apps/api/c1/resources.ts";
import { localOidc } from "../infra/federation/company-oidc.mjs";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const now = 1800000000;
function issue(nonce, patch = {}, key = privateKey) {
  return new SignJWT({
    iss: "https://identity.example.invalid",
    aud: "pp-panel",
    tenant_id: "alpha",
    sub: "member",
    iat: now,
    exp: now + 60,
    nonce,
    groups: ["owner", "finance"],
    ...patch,
  })
    .setProtectedHeader({ alg: "RS256" })
    .sign(key);
}
function setup(t) {
  let seconds = now;
  const clock = () => seconds * 1000;
  const directory = new CompanyDirectory(clock);
  const dir = mkdtempSync(join(tmpdir(), "oidc-local-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const resources = new CompanyResources(directory, dir, clock);
  function company(tenant) {
    const { owner, enroll, mailbox, reference } =
      CompanyDirectory.registrationFixture(tenant, directory);
    const operator = enroll("staff", "operator").login();
    directory.confirmAddress(owner, mailbox.take().code);
    const submitted = directory.submitProfile(owner, reference);
    for (const check of ["representative", "billing", "industry", "tax"])
      directory.approve(operator, check, true, submitted);
    directory.acceptTerms(owner, "local-v1");
    resources.put(owner, "same", Buffer.from(tenant));
    const invite = (role = "campaign") => {
      const session = directory.accept(
        directory.invite(owner, "member", role),
        "member",
      );
      return localOidc(directory, session, resources, publicKey, clock);
    };
    return { owner, invite, remove: () => directory.remove(owner, "member") };
  }
  return {
    company,
    directory,
    advance: (step = 60) => {
      seconds += step;
    },
  };
}
async function login(adapter, tenant_id = "alpha", patch = {}) {
  const { state, cookie, nonce } = adapter.begin();
  const token = await issue(nonce, { tenant_id, ...patch });
  const returned = await adapter.callback(state, token);
  return { handle: adapter.finish(cookie, returned), token };
}
test("signed login uses current employee membership and isolates cached objects after logout and regrant", async (t) => {
  const { company, directory } = setup(t);
  const alpha = company("alpha"),
    beta = company("beta");
  const a = alpha.invite(),
    b = beta.invite("finance");
  const { handle, token } = await login(a);
  const other = (await login(b, "beta")).handle;
  assert.equal(a.read(handle, "same").toString(), "alpha");
  assert.equal(b.read(other, "same").toString(), "beta");
  assert.throws(() => b.put(other, "finance-only", Buffer.from("two")));
  assert.throws(() => a.read(other, "same"));
  assert.throws(() => a.read(token, "same"));
  a.put(handle, "draft", Buffer.from("one"));
  a.logout(handle);
  assert.throws(() => a.read(handle, "same"));
  assert.throws(() => a.begin());
  assert.ok(
    directory
      .audit(alpha.owner)
      .some((row) => row.action === "logout" && row.allowed),
  );
  alpha.remove();
  const rejoined = alpha.invite("reader");
  const challenge = rejoined.begin();
  await assert.rejects(rejoined.callback(challenge.state, token));
  const fresh = (await login(rejoined)).handle;
  assert.equal(rejoined.read(fresh, "draft").toString(), "one");
  assert.throws(() => rejoined.put(fresh, "forbidden", Buffer.from("two")));
  alpha.remove();
  alpha.invite("reader");
  assert.throws(() => rejoined.read(fresh, "draft"));
  assert.equal(b.read(other, "same").toString(), "beta");
});
test("membership changes during verification and before handoff deny access", async (t) => {
  const { company } = setup(t);
  const a = company("alpha");
  const first = a.invite();
  const request = first.begin();
  const pending = first.callback(request.state, await issue(request.nonce));
  a.remove();
  const next = a.invite();
  await assert.rejects(pending);
  const { state, cookie, nonce } = next.begin();
  const returned = await next.callback(state, await issue(nonce));
  a.remove();
  a.invite();
  assert.throws(() => next.finish(cookie, returned));
});
test("OIDC verifier refuses wrong bindings, replay, invalid key and expiry", async (t) => {
  const { company, advance } = setup(t);
  const a = company("alpha").invite();
  const other = await generateKeyPair("RS256");
  for (const patch of [
    { iss: "other" },
    { aud: "other" },
    { aud: ["pp-panel", "extra"] },
    { sub: "other" },
    { tenant_id: "other" },
    { nonce: "other" },
    { exp: now },
    { exp: now + 61 },
    { iat: now + 1 },
    { azp: "other" },
    null,
  ]) {
    const { state, nonce } = a.begin();
    const token = patch
      ? await issue(nonce, patch)
      : await issue(nonce, {}, other.privateKey);
    await assert.rejects(a.callback(state, token));
    await assert.rejects(a.callback(state, await issue(nonce)));
  }
  const { state, cookie, nonce } = a.begin();
  const token = await issue(nonce);
  const replies = await Promise.allSettled([
    a.callback(state, token),
    a.callback(state, token),
  ]);
  const accepted = replies.filter((r) => r.status === "fulfilled");
  assert.equal(accepted.length, 1);
  const returned = accepted[0].value;
  assert.throws(() => a.finish("other", returned));
  const h = a.finish(cookie, returned);
  assert.throws(() => a.finish(cookie, returned));
  assert.equal(a.read(h, "same").toString(), "alpha");
  advance();
  assert.throws(() => a.read(h, "same"));
});

test("logout terminates all handles and pending return for the same membership session", async (t) => {
  const { company } = setup(t);
  const a = company("alpha").invite();
  const first = await login(a),
    second = await login(a);
  const { state, cookie, nonce } = a.begin();
  const returned = await a.callback(state, await issue(nonce));
  assert.throws(() => a.logout({}));
  assert.equal(a.read(first.handle, "same").toString(), "alpha");
  a.logout(second.handle);
  assert.throws(() => a.finish(cookie, returned));
  assert.throws(() => a.read(first.handle, "same"));
  assert.throws(() => a.put(second.handle, "forbidden", Buffer.from("one")));
});

test("expired handle cannot end newer login or transfer an unexpired download link", async (t) => {
  const { company, advance } = setup(t);
  const a = company("alpha").invite();
  const old = (await login(a, "alpha", { exp: now + 5 })).handle;
  const fresh = (await login(a)).handle;
  advance(5);
  assert.throws(() => a.logout(old), /Access denied/);
  assert.equal(a.read(fresh, "same").toString(), "alpha");
  const link = a.grant(fresh, "same");
  const next = (await login(a)).handle;
  assert.throws(() => a.download(next, link));
  assert.equal(a.download(fresh, link).toString(), "alpha");
  advance(55);
  const after = (await login(a, "alpha", { iat: now + 60, exp: now + 120 }))
    .handle;
  assert.throws(() => a.download(after, link));
  assert.throws(() => a.download(fresh, link));
  assert.equal(a.read(after, "same").toString(), "alpha");
});

function denied(adapter, h, link) {
  for (const attempt of [
    () => adapter.read(h, "same"),
    () => adapter.put(h, "new", Buffer.from("x")),
    () => adapter.enqueue(h, "same"),
    () => adapter.consume(h, "same"),
    () => adapter.report(h),
    () => adapter.exportCsv(h),
    () => adapter.grant(h, "same"),
    () => adapter.download(h, link),
    () => adapter.logout(h),
  ])
    assert.throws(attempt, /Access denied/);
}
test("both directions isolate files, queue, warm cache, links, reports and finance exports", async (t) => {
  const { company } = setup(t);
  const tenants = ["alpha", "beta"];
  const firms = tenants.map(company);
  const writers = firms.map((firm) => firm.invite());
  const sessions = await Promise.all(
    writers.map((a, i) => login(a, tenants[i])),
  );
  const links = writers.map((a, i) => {
    const { handle: h } = sessions[i];
    a.put(h, tenants[i], Buffer.from("private"));
    a.enqueue(h, "same");
    return a.grant(h, "same");
  });
  for (const [i, a] of writers.entries()) {
    const { handle: h } = sessions[i],
      other = 1 - i;
    denied(a, sessions[other].handle, links[other]);
    assert.throws(() => a.download(h, links[other]));
    assert.throws(() => a.read(h, tenants[other]));
    assert.throws(() => a.grant(h, tenants[other]));
    assert.throws(() => a.enqueue(h, tenants[other]));
    assert.throws(() => a.consume(h, tenants[other]));
    assert.throws(() => a.exportCsv(h));
    assert.deepEqual(
      a.report(h).map((row) => row.id),
      ["same", tenants[i]],
    );
    assert.equal(a.download(h, links[i]).toString(), tenants[i]);
    assert.equal(a.consume(h, "same").toString(), tenants[i]);
    a.enqueue(h, "same");
    firms[i].remove();
    denied(a, h, links[i]);
    const replacement = firms[i].invite();
    const current = (await login(replacement, tenants[i])).handle;
    assert.throws(() => replacement.consume(current, "same"));
    assert.throws(() => replacement.download(current, links[i]));
    firms[i].remove();
  }
  const finance = firms.map((firm) => firm.invite("finance"));
  const logins = await Promise.all(finance.map((a, i) => login(a, tenants[i])));
  for (const [i, a] of finance.entries()) {
    const { handle: h } = logins[i];
    assert.throws(() => a.exportCsv(logins[1 - i].handle));
    assert.equal(
      a.exportCsv(h),
      "id,bytes\r\nsame," + tenants[i].length + "\r\n" + tenants[i] + ",7\r\n",
    );
    const link = a.grant(h, "same");
    if (i === 0) a.logout(h);
    else firms[i].remove();
    denied(a, h, link);
  }
});
