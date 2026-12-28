import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CompanyDirectory, companyFixture } from "../apps/api/c1/company.js";
import { CompanyResources } from "../apps/api/c1/resources.js";
import { emergencyRemoval } from "../apps/api/c1/emergency.js";

function setup() {
  let now = 1800000000000;
  const clock = () => now;
  const directory = new CompanyDirectory(clock);
  const a = companyFixture("alpha", directory),
    b = companyFixture("beta", directory);
  const access = emergencyRemoval(directory, a.campaign, clock);
  return {
    directory,
    a,
    b,
    access,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("single emergency removal requires a named operator and independent owner, keeps another company working", (t) => {
  const { a, b, directory: d, access, clock } = setup();
  const root = mkdtempSync(join(tmpdir(), "incident-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = new CompanyResources(d, root, clock);
  const second = a.signIn("campaign");
  for (const firm of [a, b]) {
    files.put(firm.campaign, "same", Buffer.from(firm.tenant));
    files.enqueue(firm.campaign, "same");
  }
  const token = files.grant(a.campaign, "same");
  assert.equal(files.download(a.campaign, token).toString(), "alpha");
  assert.throws(() => d.remove(a.operator, "campaign"));
  for (const actor of [a.owner, a.campaign, a.moderator, b.operator])
    assert.throws(() => access.request(actor));
  access.request(a.operator);
  assert.throws(() => access.execute(a.operator));
  for (const actor of [a.operator, b.owner, a.finance])
    assert.throws(() => access.approve(actor));
  assert.throws(() => access.audit(b.owner));
  assert.throws(() => access.revoke(b.owner));
  access.approve(a.owner);
  assert.throws(() => access.approve(a.owner));
  const otherSession = a.staff.operator.login();
  for (const actor of [otherSession, b.operator, a.owner, a.moderator])
    assert.throws(() => access.execute(actor));
  access.execute(a.operator);
  assert.throws(() => access.execute(a.operator));
  assert.throws(() => access.request(a.operator));
  assert.throws(() => d.remove(a.operator, "reader"));
  assert.throws(() => d.authorize(second, "read"));
  assert.throws(() => a.signIn("campaign"));
  assert.throws(() => files.download(a.campaign, token));
  assert.throws(() => files.consume(a.owner, "same"));
  assert.throws(() => files.read(a.campaign, "same"));
  assert.equal(files.consume(b.owner, "same").toString(), "beta");
  assert.equal(files.read(a.reader, "same").toString(), "alpha");
  const rows = access.audit(a.owner);
  assert.ok(Object.isFrozen(rows) && rows.every(Object.isFrozen));
  assert.deepEqual(
    rows.filter((r) => r.allowed).map((r) => [r.action, r.actor]),
    [
      ["request", "operator"],
      ["approve", "owner"],
      ["execute", "operator"],
      ["revoke", "system"],
    ],
  );
  assert.equal(new Set(rows.map((r) => r.incident)).size, 1);
  assert.ok(rows.every((r) => r.tenant === "alpha" && r.target === "campaign"));
  assert.ok(rows.some((r) => !r.allowed && r.action === "execute"));
  assert.ok(
    rows.some(
      (r) => !r.allowed && r.action === "approve" && r.actor === "operator",
    ),
  );
  assert.ok(
    rows.some((r) => !r.allowed && r.action === "approve" && r.actor === null),
  );
  assert.ok(!JSON.stringify(rows).includes(token));
  assert.ok(!JSON.stringify(rows).includes("beta"));
  assert.equal(
    d
      .audit(a.owner)
      .filter(
        (r) => r.action === "remove" && r.allowed && r.detail === "campaign",
      ).length,
    1,
  );
});

test("expiry covers the request, exact deadline and a backward clock, with no revival", () => {
  for (const delta of [300000, -1, Number.NaN]) {
    const { access, a, directory, advance } = setup();
    access.request(a.operator);
    access.approve(a.owner);
    advance(delta);
    assert.throws(() => access.execute(a.operator));
    advance(-delta);
    assert.throws(() => access.execute(a.operator));
    assert.equal(directory.authorize(a.campaign, "campaign").tenant, "alpha");
  }
  const { access, a, advance } = setup();
  access.request(a.operator);
  advance(300000);
  assert.throws(() => access.approve(a.owner));
  assert.ok(access.audit(a.owner).some((row) => row.action === "expire"));
});

test("withdrawn consent, logout and membership replacement cancel pending emergency authority", () => {
  for (const reason of [
    "withdraw",
    "ownerLogout",
    "operatorLogout",
    "operatorRevoke",
    "replacement",
  ]) {
    const { access, a, directory: d } = setup();
    access.request(a.operator);
    access.approve(a.owner);
    let member = a.campaign;
    if (reason === "withdraw") access.revoke(a.owner);
    if (reason === "ownerLogout") d.logout(a.owner);
    if (reason === "operatorLogout") d.logout(a.operator);
    if (reason === "operatorRevoke") a.revokeStaff("operator");
    if (reason === "replacement") {
      d.remove(a.owner, "campaign");
      member = d.accept(d.invite(a.owner, "campaign", "reader"), "campaign");
    }
    assert.throws(() => access.execute(a.operator));
    assert.equal(d.authorize(member, "read").tenant, "alpha");
  }
});

test("the emergency scope excludes owners and staff and does not extend when approved late", () => {
  const { access, a, directory, advance, clock } = setup();
  for (const actor of [a.owner, a.moderator, a.operator, a.refund])
    assert.throws(() => emergencyRemoval(directory, actor, clock));
  access.request(a.operator);
  advance(299999);
  access.approve(a.owner);
  advance(1);
  assert.throws(() => access.execute(a.operator));
  assert.equal(directory.authorize(a.campaign, "read").tenant, "alpha");
});
