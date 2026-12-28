import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companyFixture } from "../apps/api/c1/company.js";
import { Documents } from "../apps/api/c1/documents.js";

const input = {
  orderId: "order",
  kind: "final",
  key: "retry",
  requiresReceipt: true,
} as const;
function setup(t: TestContext) {
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const dir = mkdtempSync(join(tmpdir(), "c3-docs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const amounts = { net: 900, tax: 77, refundNet: 120, refundTax: 9 };
  const open = () => {
    const docs = new Documents(a.directory, dir, (tenant, id) =>
      tenant === a.tenant && ["order", "other"].includes(id)
        ? amounts
        : undefined,
    );
    t.after(() => docs.close());
    return docs;
  };
  return { a, b, amounts, open, docs: open() };
}
test("lost issue response and restart preserve one scoped number and one pending event", (t) => {
  const { a, b, docs, open } = setup(t);
  const first = docs.issue(a.finance, input);
  assert.match(first.number, /^TEST-/);
  assert.equal(first.net, 900);
  assert.equal(first.tax, 77);
  assert.equal(first.status, "pending");
  assert.equal(first.ksef, null);
  assert.equal(first.upo, null);
  docs.close();
  const other = open();
  assert.deepEqual(other.issue(a.owner, input), first);
  assert.deepEqual(other.download(a.finance, first.number), first);
  assert.deepEqual(
    other.history(a.owner, first.number).map((e) => e.status),
    ["pending"],
  );
  assert.throws(() => other.issue(a.finance, { ...input, orderId: "other" }));
  assert.throws(() =>
    other.issue(a.finance, { ...input, requiresReceipt: false }),
  );
  assert.throws(() => other.issue(b.finance, input));
  assert.throws(() => other.download(b.owner, first.number));
  assert.throws(() => other.history(b.finance, first.number));
  assert.throws(() => other.issue(a.reader, input));
  assert.throws(() => other.download(a.campaign, first.number));
  a.directory.remove(a.owner, "finance");
  assert.throws(() => other.download(a.finance, first.number));
});
test("offline resumes once across connections, terminal decisions cannot be overwritten", (t) => {
  const { a, b, docs, open } = setup(t);
  const peer = open();
  const { number } = docs.issue(a.finance, input);
  for (const actor of [a.finance, b.operator, a.moderator])
    assert.throws(() => docs.resolve(actor, number, "accepted"));
  docs.resolve(a.operator, number, "offline");
  peer.resolve(a.operator, number, "offline");
  const accepted = peer.resolve(a.operator, number, "accepted");
  assert.match(accepted.ksef ?? "", /^TEST-KSEF-/);
  assert.match(accepted.upo ?? "", /^TEST-UPO-/);
  assert.deepEqual(docs.resolve(a.operator, number, "accepted"), accepted);
  assert.throws(() => docs.resolve(a.operator, number, "rejected"));
  assert.throws(() => docs.resolve(a.operator, number, "offline"));
  assert.deepEqual(open().issue(a.finance, input), accepted);
  assert.deepEqual(
    docs.history(a.owner, number).map((e) => [e.status, e.user]),
    [
      ["pending", "finance"],
      ["offline", "operator"],
      ["accepted", "operator"],
    ],
  );
  const alt = {
    ...input,
    kind: "advance",
    key: "other",
    requiresReceipt: false,
  } as const;
  const second = docs.issue(a.finance, alt);
  assert.notEqual(second.number, number);
  docs.resolve(a.operator, second.number, "offline");
  const rejected = docs.resolve(a.operator, second.number, "rejected");
  assert.equal(rejected.ksef, null);
  assert.equal(rejected.upo, null);
  assert.throws(() => peer.resolve(a.operator, second.number, "accepted"));
  assert.deepEqual(peer.download(a.finance, second.number), rejected);
});
test("correction requires an accepted original for the same order and a bounded refund snapshot", (t) => {
  const { a, b, docs, amounts } = setup(t);
  const first = docs.issue(a.finance, input);
  const correction = {
    ...input,
    kind: "correction",
    key: "adjust",
    original: first.number,
    requiresReceipt: false,
  } as const;
  assert.throws(() => docs.issue(a.finance, correction));
  docs.resolve(a.operator, first.number, "accepted");
  assert.throws(() =>
    docs.issue(a.finance, { ...correction, orderId: "other" }),
  );
  assert.throws(() => docs.issue(b.finance, correction));
  const tampered = { ...correction, net: 1 };
  assert.throws(() => docs.issue(a.finance, tampered));
  for (const n of [0, -1, 1.2, 901, NaN]) {
    amounts.refundNet = n;
    amounts.refundTax = 0;
    assert.throws(() => docs.issue(a.finance, correction));
  }
  amounts.refundNet = 120;
  amounts.refundTax = 9;
  const item = docs.issue(a.finance, correction);
  assert.equal(item.original, first.number);
  assert.equal(item.net, -120);
  assert.equal(item.tax, -9);
  amounts.refundNet = 130;
  assert.deepEqual(docs.issue(a.finance, correction), item);
  assert.throws(() => docs.issue(a.finance, { ...correction, key: "again" }));
  const done = docs.resolve(a.operator, item.number, "accepted");
  assert.equal(done.upo, null);
  assert.equal(done.ksef, null);
  assert.equal(docs.download(a.owner, first.number).net, 900);
});
test("revoked finance cannot finish issuing during settlement lookup", (t) => {
  const a = companyFixture();
  const dir = mkdtempSync(join(tmpdir(), "c3-revoked-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const docs = new Documents(a.directory, dir, () => {
    a.directory.remove(a.owner, "finance");
    return { net: 10, tax: 0, refundNet: 0, refundTax: 0 };
  });
  t.after(() => docs.close());
  assert.throws(() => docs.issue(a.finance, input));
});
