import test from "node:test";
import assert from "node:assert/strict";
import { acceptFederation } from "../packages/contracts/federation.js";

const policy = {
  tenant: "company-a",
  issuer: "https://identity.example.invalid",
  audience: "pp-panel",
  recipient: "https://panel.example.invalid/login",
  requestId: "req",
  role: "author",
  subject: "user",
  protocol: "saml",
} as const;
const assertion = {
  ...policy,
  roles: ["author"],
  id: "one",
  notBefore: 100,
  expires: 160,
};

test("one verified login is accepted once under concurrent delivery", async () => {
  const seen = new Set<string>();
  async function consume(key: string, expiry: number) {
    assert.equal(expiry, 160);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }
  const results = await Promise.all(
    [1, 2].map(() => acceptFederation(assertion, policy, 100, consume)),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(results.find(Boolean), {
    tenant: "company-a",
    issuer: policy.issuer,
    subject: "user",
    role: "author",
  });
});

test("wrong company, binding, time or role cannot consume a login", async () => {
  let consumed = false;
  for (const change of [
    { tenant: "company-b" },
    { issuer: "other" },
    { audience: "other" },
    { requestId: "other" },
    { recipient: "other" },
    { subject: "other" },
    { protocol: "cas" },
    { roles: ["reviewer"] },
    { roles: ["author", "reviewer"] },
    { roles: "author" },
    { id: " " },
    { expires: 100 },
    { expires: NaN },
    { notBefore: 101 },
  ]) {
    assert.equal(
      await acceptFederation(
        { ...assertion, ...change },
        policy,
        100,
        async () => {
          consumed = true;
          return true;
        },
      ),
      null,
    );
  }
  assert.equal(consumed, false);
});

test("CAS uses its own binding and replay storage failures deny access", async () => {
  const second = {
    ...policy,
    tenant: "company-b",
    protocol: "cas",
    role: "reviewer",
  } as const;
  const ticket = { ...assertion, ...second, roles: ["reviewer"] };
  assert.equal(
    (await acceptFederation(ticket, second, 159, async () => true))?.tenant,
    "company-b",
  );
  assert.equal(
    await acceptFederation(ticket, second, 159, async () => {
      throw Error("offline");
    }),
    null,
  );
});
