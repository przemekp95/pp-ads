import test from "node:test";
import assert from "node:assert/strict";
import {
  CompanyDirectory,
  companyFixture,
  type Session,
  type Action,
  type Role,
} from "../apps/api/c1/company.js";

test("pending registration needs address, representation, billing, industry, tax and required terms", () => {
  const d = new CompanyDirectory();
  const owner = d.register("alpha", "founder");
  const operator = d.staff("alpha", "pp", "operator", true);
  assert.equal(d.ready("missing"), false);
  assert.throws(() => d.register("alpha", "impostor"));
  assert.throws(() => d.authorize(owner, "campaign"));
  assert.throws(() => d.approve(owner, "industry", true));
  assert.throws(() => d.acceptTerms(owner, "wrong"));
  d.acceptTerms(owner, "local-v1");
  for (const check of [
    "representative",
    "billing",
    "industry",
    "tax",
  ] as const) {
    d.approve(operator, check, true);
    assert.equal(d.ready("alpha"), false);
  }
  d.confirmAddress(owner);
  assert.ok(d.ready("alpha"));
  for (const check of [
    "representative",
    "billing",
    "industry",
    "tax",
  ] as const) {
    d.approve(operator, check, false);
    assert.equal(d.ready("alpha"), false);
    assert.throws(() => d.authorize(owner, "finance"));
    d.approve(operator, check, true);
  }
  d.requireTerms(operator, "local-v2");
  assert.equal(d.ready("alpha"), false);
  assert.throws(() => d.acceptTerms(owner, "local-v1"));
  d.acceptTerms(owner, "local-v2");
  assert.equal(d.ready("alpha"), true);
  assert.ok(
    d
      .audit(owner)
      .some((row) => row.action === "acceptTerms" && row.detail === "local-v2"),
  );
});
test("membership derives tenant and role, including each MFA protected PP actor", () => {
  const f = companyFixture();
  const d = f.directory;
  const allowed: Record<Role, Action[]> = {
    owner: ["owner", "campaign", "finance"],
    campaign: ["campaign"],
    finance: ["finance"],
    reader: [],
    operator: ["operator"],
    moderator: ["moderate"],
    refund: ["refund"],
  };
  for (const role of Object.keys(allowed) as Role[]) {
    const session = f[role];
    assert.ok(Object.isFrozen(session));
    assert.equal(d.authorize(session, "read").tenant, f.tenant);
    for (const action of [
      "owner",
      "campaign",
      "finance",
      "moderate",
      "refund",
      "operator",
    ] as const) {
      if (allowed[role].includes(action))
        assert.equal(d.authorize(session, action).role, role);
      else assert.throws(() => d.authorize(session, action));
    }
  }
  for (const role of ["moderator", "refund", "operator"] as const) {
    for (const mfa of [false, "true" as unknown as boolean])
      assert.throws(() => d.staff(f.tenant, "guest", role, mfa));
  }
  assert.throws(() => d.authorize(f.owner, "constructor" as Action));
  assert.throws(() =>
    d.authorize(JSON.parse(JSON.stringify(f.owner)), "owner"),
  );
  assert.throws(() =>
    d.authorize(
      {
        tenant: f.tenant,
        user: "founder",
        role: "owner",
      } as unknown as Session,
      "read",
    ),
  );
  assert.throws(() => new CompanyDirectory().authorize(f.owner, "owner"));
  assert.throws(() => d.invite(f.owner, "pp", "operator" as "reader"));
  assert.throws(() => d.remove(f.owner, d.authorize(f.operator, "read").user));
});
test("invitations bind user, directory, tenant and expiry and are single-use", () => {
  let now = 100;
  const d = new CompanyDirectory(() => now);
  const a = companyFixture("alpha", d),
    b = companyFixture("beta", d);
  assert.throws(() => d.invite(a.finance, "new", "reader"));
  const ticket = d.invite(a.owner, "new", "reader");
  assert.throws(() => d.invite(a.owner, "new", "campaign"));
  assert.throws(() => d.cancel(b.owner, ticket));
  assert.throws(() => d.accept(ticket, "wrong"));
  assert.throws(() => new CompanyDirectory().accept(ticket, "new"));
  assert.throws(() => d.accept(JSON.parse(JSON.stringify(ticket)), "new"));
  const session = d.accept(ticket, "new");
  assert.equal(d.authorize(session, "read").tenant, "alpha");
  assert.throws(() => d.accept(ticket, "new"));
  assert.throws(() => d.invite(a.owner, "new", "finance"));
  const canceled = d.invite(a.owner, "second", "campaign");
  d.cancel(a.owner, canceled);
  assert.throws(() => d.accept(canceled, "second"));
  const expired = d.invite(a.owner, "second", "campaign");
  now += 24 * 60 * 60 * 1000;
  assert.throws(() => d.accept(expired, "second"));
  d.accept(d.invite(a.owner, "second", "reader"), "second");
});
test("remove invalidates every old grant even after rejoin and audit remains tenant scoped", () => {
  const a = companyFixture("alpha");
  const d = a.directory;
  const b = companyFixture("beta", d);
  const old = d.authorize(a.finance, "finance");
  const peer = b.finance;
  assert.equal(d.authorize(peer, "finance").user, old.user);
  d.remove(a.owner, old.user);
  assert.throws(() => d.authorize(a.finance, "finance"));
  assert.equal(d.authorize(peer, "finance").tenant, "beta");
  const rejoined = d.accept(d.invite(a.owner, old.user, "finance"), old.user);
  assert.ok(d.authorize(rejoined, "finance").epoch > old.epoch);
  assert.throws(() => d.authorize(a.finance, "read"));
  assert.throws(() => d.audit(a.reader));
  const rows = d.audit(a.owner);
  assert.ok(rows.every((r) => r.tenant === "alpha" && Object.isFrozen(r)));
  assert.ok(
    rows.some(
      (r) => r.user === old.user && r.action === "finance" && !r.allowed,
    ),
  );
  assert.ok(!JSON.stringify(rows).includes("beta"));
});
test("denies are attributed to the authenticated tenant without trusting forged claims", () => {
  const a = companyFixture("alpha");
  const d = a.directory;
  const b = companyFixture("beta", d);
  const before = d.audit(b.owner).length;
  assert.throws(() =>
    d.authorize({ ...a.owner, tenant: "beta" } as Session, "finance"),
  );
  assert.throws(() => d.authorize(a.reader, "finance"));
  assert.throws(() => d.authorize(a.reader, "secret" as Action));
  const rows = d.audit(a.owner);
  assert.ok(
    rows.some(
      (row) =>
        row.action === "finance" && !row.allowed && row.user === "reader",
    ),
  );
  assert.ok(!JSON.stringify(rows).includes("secret"));
  assert.equal(d.audit(b.owner).length, before + 1);
});
test("no access by forged approval or stale terms after rollback", () => {
  const { directory: d, tenant, owner, operator, campaign } = companyFixture();
  assert.throws(() => d.approve(operator, "tax", "true" as unknown as boolean));
  assert.throws(() => d.approve(operator, "constructor" as "tax", true));
  d.requireTerms(operator, "local-v2");
  d.requireTerms(operator, "local-v1");
  assert.equal(d.ready(tenant), false);
  assert.throws(() => d.authorize(campaign, "campaign"));
  d.acceptTerms(owner, "local-v1");
  assert.equal(d.authorize(campaign, "campaign").role, "campaign");
});

test("C1 logout ends one session, removal invalidates all sessions and the old fixture identity", () => {
  const a = companyFixture();
  const d = a.directory;
  const b = companyFixture("beta", d);
  const second = a.signIn("finance");
  const principal = d.authorize(a.finance, "finance");
  assert.notEqual(second, a.finance);
  assert.deepEqual(d.authorize(second, "finance"), principal);
  assert.throws(() => d.logout({} as Session));
  assert.throws(() => new CompanyDirectory().logout(a.finance));
  d.logout(a.finance);
  d.logout(a.finance);
  assert.throws(() => d.authorize(a.finance, "read"));
  assert.equal(d.authorize(second, "finance").tenant, a.tenant);
  const fresh = a.signIn("finance");
  d.remove(a.owner, principal.user);
  for (const stale of [a.finance, second, fresh])
    assert.throws(() => d.authorize(stale, "finance"));
  assert.throws(() => a.signIn("finance"));
  const rejoined = d.accept(
    d.invite(a.owner, principal.user, "reader"),
    principal.user,
  );
  assert.throws(() => a.signIn("finance"));
  assert.throws(() => d.authorize(rejoined, "finance"));
  assert.equal(d.authorize(rejoined, "read").role, "reader");
  assert.equal(d.authorize(b.finance, "finance").tenant, b.tenant);
  const rows = d.audit(a.owner).filter((r) => r.user === principal.user);
  assert.equal(
    rows.filter((r) => r.action === "logout" && r.allowed).length,
    1,
  );
  assert.ok(rows.some((r) => r.action === "read" && !r.allowed));
  assert.ok(rows.some((r) => r.action === "signIn" && !r.allowed));
});

test("C1 trusted fixture cannot restore withdrawn PP roles or reuse another tenant's grant", () => {
  const a = companyFixture();
  const d = a.directory;
  const b = companyFixture("beta", d);
  for (const [role, action] of [
    ["moderator", "moderate"],
    ["refund", "refund"],
    ["operator", "operator"],
  ] as const) {
    const user = d.authorize(a[role], action).user;
    assert.throws(() => a.signIn(role));
    assert.throws(() => a.signIn(role, "true" as unknown as boolean));
    const active = a.signIn(role, true);
    assert.equal(d.authorize(active, action).tenant, a.tenant);
    d.logout(a[role]);
    assert.throws(() => d.authorize(a[role], action));
    assert.throws(() => d.remove(a.owner, user));
    a.revokeStaff(role);
    assert.throws(() => d.authorize(active, action));
    assert.throws(() => a.signIn(role, true));
    assert.equal(d.authorize(b[role], action).tenant, b.tenant);
    const next = d.staff(a.tenant, user, role, true);
    assert.throws(() => a.revokeStaff(role));
    assert.throws(() => a.signIn(role, true));
    assert.throws(() => d.authorize(active, action));
    assert.equal(d.authorize(next, action).role, role);
  }
  assert.throws(() => a.revokeStaff("owner" as "operator"));
  assert.throws(() => a.signIn("constructor" as Role, true));
  assert.equal(
    d.audit(a.owner).filter((r) => r.action === "revokeStaff" && r.allowed)
      .length,
    3,
  );
});

test("C1 invitation and refusal history contains only its own ordered operations", () => {
  const a = companyFixture(),
    d = a.directory,
    b = companyFixture("beta", d);
  const offset = d.audit(a.owner).length;
  const ticket = d.invite(a.owner, "new-reader", "reader");
  assert.throws(() => d.cancel(b.owner, ticket));
  assert.throws(() => d.accept(ticket, "wrong"));
  const member = d.accept(ticket, "new-reader");
  assert.throws(() => d.authorize(member, "finance"));
  d.remove(a.owner, "new-reader");
  assert.throws(() => d.authorize(member, "read"));
  const rows = d
    .audit(a.owner)
    .slice(offset)
    .filter(
      (row) =>
        ["invite", "accept", "remove"].includes(row.action) || !row.allowed,
    );
  assert.deepEqual(
    rows.map((r) => [r.action, r.allowed]),
    [
      ["invite", true],
      ["accept", false],
      ["accept", true],
      ["finance", false],
      ["remove", true],
      ["read", false],
    ],
  );
  assert.equal(rows[0].detail, "new-reader:reader");
  assert.ok(!JSON.stringify(d.audit(b.owner)).includes("new-reader"));
});

test("every missing company prerequisite independently prevents a quote and blocks acceptance", async () => {
  const { Quotes } = await import("../apps/api/c1/quotes.js");
  const d = new CompanyDirectory();
  const owner = d.register("alpha", "founder");
  const operator = d.staff("alpha", "pp", "operator", true);
  const quotes = new Quotes(d, () => Date.UTC(2026, 0), 2300);
  const issue = () =>
    quotes.quote(owner, {
      placement: "pre-roll",
      format: "video",
      period: "day",
      targeting: "all",
      net: 10000,
    });
  const checks = ["representative", "billing", "industry", "tax"] as const;
  for (const check of checks) d.approve(operator, check, true);
  d.acceptTerms(owner, "local-v1");
  assert.throws(issue, /Access denied/);
  d.confirmAddress(owner);
  const offer = issue();
  const accept = () =>
    quotes.accept(owner, {
      quoteId: offer.id,
      version: offer.version,
      key: "single",
    });
  for (const check of checks) {
    d.approve(operator, check, false);
    assert.throws(issue, /Access denied/);
    assert.throws(accept, /Access denied/);
    d.approve(operator, check, true);
  }
  d.requireTerms(operator, "local-v2");
  assert.throws(issue, /Access denied/);
  assert.throws(accept, /Access denied/);
  d.acceptTerms(owner, "local-v2");
  assert.equal(issue().tenant, "alpha");
});
