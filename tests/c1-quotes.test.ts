import test from "node:test";
import assert from "node:assert/strict";
import { Quotes, type Scope } from "../apps/api/c1/quotes.js";
import { companyFixture } from "../apps/api/c1/company.js";
const scope: Scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
};
const request = { ...scope, net: 10000 };
function setup() {
  const a = companyFixture();
  const b = companyFixture("beta", a.directory);
  let ms = Date.UTC(2026, 0);
  const q = new Quotes(a.directory, () => ms, 2300);
  const quote = q.quote(a.campaign, request);
  const accept = { quoteId: quote.id, version: quote.version, key: "once" };
  return {
    a,
    b,
    q,
    quote,
    accept,
    set: (t: number) => {
      ms = t;
    },
  };
}
test("D0 CPM in grosz, whole impressions, explicit synthetic tax rounded half up", () => {
  const { q, a, quote } = setup();
  assert.deepEqual(
    [
      quote.currency,
      quote.net,
      quote.tax,
      quote.gross,
      quote.cpm,
      quote.impressions,
    ],
    ["PLN", 10000, 2300, 12300, 2500, 4000],
  );
  assert.equal(q.quote(a.owner, { ...request, net: 10050 }).tax, 2312);
  assert.equal(
    q.quote(a.owner, { ...request, placement: "mid-roll" }).impressions,
    3333,
  );
  assert.equal(
    q.quote(a.owner, { ...request, placement: "post-roll" }).cpm,
    1500,
  );
  assert.equal(q.quote(a.owner, { ...request, placement: "live" }).cpm, 2500);
  assert.equal(
    q.quote(a.owner, { ...request, targeting: "context" }).cpm,
    2700,
  );
  assert.equal(q.quote(a.owner, { ...request, period: "week" }).cpm, 2400);
  assert.equal(q.quote(a.owner, { ...request, format: "audio" }).cpm, 2400);
  assert.ok(quote.terms.length > 0);
  for (const tax of [-1, 0.5, NaN, 10001])
    assert.throws(() => new Quotes(a.directory, Date.now, tax));
  for (const net of [9999, 10000.1, Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => q.quote(a.owner, { ...request, net }));
  const forged = { ...request, cpm: 1 };
  assert.throws(() => q.quote(a.owner, forged));
  assert.throws(() => q.quote(a.reader, request));
});
test("acceptance is exclusive, versioned and immutable across price changes", () => {
  const { q, a, b, quote, accept, set } = setup();
  const pending = q.quote(a.owner, request);
  assert.throws(() => q.accept(a.campaign, accept));
  assert.throws(() => q.accept(b.owner, accept));
  assert.throws(() => q.accept(a.finance, { ...accept, version: 0 }));
  const order = q.accept(a.finance, accept);
  assert.ok(Object.isFrozen(order) && Object.isFrozen(order.quote));
  assert.equal(
    order.acceptedBy,
    a.directory.authorize(a.finance, "finance").user,
  );
  assert.throws(() => q.accept(a.finance, { ...accept, key: "other" }));
  assert.throws(() => q.accept(a.finance, { ...accept, quoteId: pending.id }));
  assert.throws(() => q.order(b.owner, order.id));
  assert.throws(() => q.reprice(a.owner, scope, 2600));
  const version = q.reprice(a.operator, scope, 2600);
  assert.equal(q.quote(b.owner, request).cpm, 2500);
  assert.throws(() =>
    q.accept(a.owner, { ...accept, key: "stale", quoteId: pending.id }),
  );
  const fresh = q.quote(a.owner, request);
  assert.equal(fresh.version, version);
  assert.throws(() =>
    q.accept(a.finance, { ...accept, key: "again", quoteId: fresh.id }),
  );
  const next = q.accept(a.finance, {
    quoteId: fresh.id,
    version,
    key: "again",
  });
  assert.equal(next.quote.cpm, 2600);
  assert.equal(q.order(a.owner, order.id).quote.cpm, 2500);
  set(quote.expiresAt);
  assert.equal(q.accept(a.finance, accept), order);
});
test("expiry boundary and lost access reject new acceptance", () => {
  const { q, a, set, quote, accept } = setup();
  set(quote.expiresAt);
  assert.throws(() => q.accept(a.finance, accept));
  const fresh = q.quote(a.owner, request);
  a.directory.remove(a.owner, a.directory.authorize(a.finance, "finance").user);
  assert.throws(() => q.accept(a.finance, { ...accept, quoteId: fresh.id }));
});
test("synthetic coverage bound to tenant, accepted amount, exact scope and finite volume", () => {
  const { q, a, b, quote, accept } = setup();
  const order = q.accept(a.finance, accept);
  const use = (id: string) => q.consume(a.tenant, order.id, scope, id);
  assert.equal(use("one"), false);
  assert.throws(() => q.cover(a.owner, order.id, quote.gross));
  assert.throws(() => q.cover(b.operator, order.id, quote.gross));
  assert.throws(() => q.cover(a.operator, order.id, quote.gross - 1));
  q.cover(a.operator, order.id, quote.gross);
  assert.equal(q.consume(b.tenant, order.id, scope, "one"), false);
  assert.equal(
    q.consume(a.tenant, order.id, { ...scope, period: "week" }, "one"),
    false,
  );
  assert.equal(use("one"), true);
  assert.equal(use("one"), false);
  for (let i = 1; i < quote.impressions; i++)
    assert.equal(use(String(i)), true);
  q.cover(a.operator, order.id, quote.gross);
  assert.equal(use("overflow"), false);
});
test("no extension on repeat, loss of eligibility blocks consumption immediately", () => {
  const { q, a, quote, accept, set } = setup();
  const order = q.accept(a.finance, accept);
  q.cover(a.operator, order.id, quote.gross);
  a.directory.approve(a.operator, "industry", false);
  assert.equal(q.consume(a.tenant, order.id, scope, "one"), false);
  a.directory.approve(a.operator, "industry", true);
  set(order.acceptedAt + 86400000);
  assert.throws(() => q.cover(a.operator, order.id, quote.gross));
  assert.equal(q.consume(a.tenant, order.id, scope, "two"), false);
});
test("last valid millisecond and independent tenant keys preserve acceptance identity", () => {
  const { a, b, q, quote, set, accept } = setup();
  const other = q.quote(b.campaign, request);
  set(quote.expiresAt - 1);
  const order = q.accept(a.finance, accept);
  assert.equal(order.acceptedAt, quote.expiresAt - 1);
  assert.equal(
    order.acceptedEpoch,
    a.directory.authorize(a.finance, "finance").epoch,
  );
  assert.throws(() => q.accept(a.owner, accept));
  const independent = q.accept(b.finance, { ...accept, quoteId: other.id });
  assert.notEqual(independent.id, order.id);
  assert.equal(independent.tenant, b.tenant);
  assert.throws(() => q.accept(b.finance, accept));
});
test("audio is priced for preview only and rejection does not consume the acceptance key", () => {
  const { a, q, accept } = setup();
  const audio = q.quote(a.owner, { ...request, format: "audio" });
  assert.equal(audio.cpm, 2400);
  assert.match(audio.terms, /tylko do podglądu/);
  assert.throws(
    () =>
      q.accept(a.finance, {
        ...accept,
        quoteId: audio.id,
        version: audio.version,
      }),
    /Quote refused/,
  );
  assert.equal(q.accept(a.finance, accept).quote.format, "video");
});
