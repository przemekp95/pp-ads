import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Moderation, sampleCreative } from "../apps/api/c1/moderation.js";
import { companyFixture } from "../apps/api/c1/company.js";
const scope = {
  placement: "pre-roll",
  format: "video",
  period: "day",
  targeting: "all",
} as const;
const sample = Buffer.from("synthetic unit test spot");
const pin = createHash("sha256").update(sample).digest("hex");
function fixture() {
  const files = { read: () => sample };
  const company = companyFixture();
  let calls = 0;
  const gate = new Moderation(
    company.directory,
    {
      consume: (tenant, order, actual) => {
        calls++;
        return (
          tenant === company.tenant &&
          order === "order1" &&
          JSON.stringify(actual) === JSON.stringify(scope)
        );
      },
    },
    files,
    pin,
  );
  const creative = { ...sampleCreative(scope), spot: pin };
  const version = gate.submit(company.campaign, creative);
  const input = {
    id: creative.id,
    version,
    scope,
    context: "orbita",
    requestId: "request1",
    orderId: "order1",
  };
  return {
    ...company,
    files,
    gate,
    creative,
    version,
    input,
    calls: () => calls,
  };
}
test("Only reviewed exact scope can consume synthetic coverage once", () => {
  const {
    gate,
    campaign,
    moderator,
    input,
    creative,
    version,
    calls,
    directory,
  } = fixture();
  const decide = (requestId: string, patch = {}) =>
    gate.decide(campaign, { ...input, requestId, ...patch }).fill;
  assert.equal(decide("before"), false);
  assert.throws(() => gate.review(campaign, creative.id, version, true, "ok"));
  gate.review(moderator, creative.id, version, true, "ok");
  assert.equal(decide("before"), false);
  for (const [key, value] of Object.entries({
    placement: "live",
    targeting: "context",
    period: "week",
    format: "audio",
  })) {
    assert.equal(decide(key, { scope: { ...scope, [key]: value } }), false);
  }
  assert.equal(calls(), 0);
  assert.equal(decide("no-order", { orderId: undefined }), false);
  assert.equal(decide("short", { orderId: "empty" }), false);
  assert.equal(decide("once"), true);
  assert.equal(decide("once"), false);
  assert.equal(calls(), 2);
  const other = companyFixture("beta", directory);
  assert.throws(() => gate.decide(other.campaign, input));
  assert.deepEqual(gate.audit(other.owner), []);
  assert.equal(gate.report(campaign, creative.id).impressions, 1);
});
test("Spot, URL and scope edits require fresh review and preserve rejection evidence", () => {
  const { gate, campaign, moderator, input, creative } = fixture();
  let version = input.version;
  for (const patch of [
    { url: "https://pp.example/stream" },
    { scope: { ...scope, period: "week" as const } },
    { spot: "a".repeat(64) },
  ]) {
    gate.review(moderator, input.id, version, true, "ok");
    const next = { ...creative, ...patch };
    const previous = version;
    version = gate.submit(campaign, next);
    assert.throws(() => gate.review(moderator, input.id, previous, true, "ok"));
    assert.equal(
      gate.decide(campaign, {
        ...input,
        scope: next.scope,
        version,
        requestId: `edit${version}`,
      }).fill,
      false,
    );
  }
  assert.throws(() => gate.review(moderator, input.id, version, false, " "));
  gate.review(moderator, input.id, version, false, "Unverified spot");
  assert.equal(gate.audit(moderator).at(-1)?.reason, "Unverified spot");
  assert.throws(() => gate.review(moderator, input.id, version, true, "ok"));
});
test("Trusted catalog rejects substitutions, unknown fields and operator impersonation", () => {
  const { gate, campaign, creative, moderator } = fixture();
  assert.throws(() =>
    gate.submit(campaign, { ...creative, house: true } as typeof creative),
  );
  for (const [key, value] of Object.entries({
    spot: "b".repeat(64),
    caption: "forged",
    rights: "missing",
    url: "https://pp.example@evil.example/",
    category: "gambling",
    context: "children",
  })) {
    const version = gate.submit(campaign, { ...creative, [key]: value });
    assert.throws(() =>
      gate.review(moderator, creative.id, version, true, "ok"),
    );
  }
});
test("house requires PP operator, separate review and lifetime cap without an order", () => {
  const { gate, campaign, operator, moderator, input, creative, calls } =
    fixture();
  assert.throws(() => gate.house(campaign, input.id, input.version, 1));
  const version = gate.house(operator, input.id, input.version, 1);
  const ask = (requestId: string, v = version) =>
    gate.decide(campaign, {
      ...input,
      version: v,
      orderId: undefined,
      requestId,
    }).fill;
  assert.equal(ask("pending"), false);
  gate.review(moderator, input.id, version, true, "accepted");
  assert.equal(ask("first"), true);
  assert.equal(ask("second"), false);
  const next = gate.submit(campaign, creative);
  gate.review(moderator, input.id, next, true, "accepted");
  assert.equal(ask("edited", next), false);
  assert.equal(calls(), 0);
  assert.deepEqual(gate.report(campaign, input.id), {
    house: true,
    approved: true,
    version: next,
    impressions: 1,
    paid: 0,
    revenue: 0,
    invoices: 0,
  });
});
test("No decision-side creative override, even by a campaign editor, and detached audit snapshots", () => {
  const { gate, campaign, moderator, input, creative } = fixture();
  gate.review(moderator, input.id, input.version, true, "ok");
  const forged = { ...input, url: "https://example.invalid/" };
  assert.throws(() => gate.decide(campaign, forged));
  const submission = gate.audit(campaign)[0].creative;
  assert.ok(submission);
  submission.url = "https://example.invalid/";
  creative.url = "https://example.invalid/";
  assert.equal(gate.audit(campaign)[0].creative?.url, "https://pp.example/");
  assert.ok(gate.decide(campaign, input).fill);
});
test("Accepted order needs separate simulated coverage and active company status at each decision", async () => {
  const { Quotes } = await import("../apps/api/c1/quotes.js");
  const { directory, operator, finance, campaign, moderator } =
    companyFixture();
  let now = Date.UTC(2026, 0);
  const quotes = new Quotes(directory, () => now, 2300);
  const gate = new Moderation(directory, quotes, { read: () => sample }, pin);
  const quote = quotes.quote(campaign, { ...scope, net: 10000 });
  const order = quotes.accept(finance, {
    quoteId: quote.id,
    version: quote.version,
    key: "first",
  });
  const creative = { ...sampleCreative(scope), spot: pin };
  const version = gate.submit(campaign, creative);
  gate.review(moderator, creative.id, version, true, "ok");
  const decide = (requestId: string) =>
    gate.decide(campaign, {
      id: creative.id,
      version,
      scope,
      context: "orbita",
      requestId,
      orderId: order.id,
    }).fill;
  assert.equal(decide("unfunded"), false);
  quotes.cover(operator, order.id, order.quote.gross);
  assert.equal(decide("unfunded"), false);
  assert.equal(decide("funded"), true);
  directory.approve(operator, "industry", false);
  assert.throws(() => decide("blocked"));
  directory.approve(operator, "industry", true);
  now += 86400000;
  assert.equal(decide("expired"), false);
  assert.equal(gate.report(campaign, creative.id).impressions, 1);
});
for (const house of [false, true])
  test(`Explicit context required before ${house ? "house" : "order"} quota`, () => {
    const { gate, input, operator, moderator, campaign, calls } = fixture();
    const version = house
      ? gate.house(operator, input.id, input.version, 1)
      : input.version;
    gate.review(moderator, input.id, version, true, "ok");
    const missing = {
      ...input,
      version,
      orderId: house ? undefined : input.orderId,
    };
    Reflect.deleteProperty(missing, "context");
    assert.throws(() => gate.decide(campaign, missing));
    const wrong = { ...missing, context: "children" };
    assert.equal(gate.decide(campaign, wrong).fill, false);
    assert.equal(calls(), 0);
    assert.equal(gate.report(campaign, input.id).impressions, 0);
    assert.equal(
      gate.decide(campaign, { ...wrong, context: "orbita", requestId: "valid" })
        .fill,
      true,
    );
    assert.equal(calls(), house ? 0 : 1);
  });

for (const house of [false, true])
  test(`Missing and substituted bytes cannot consume ${house ? "house" : "order"} quota`, () => {
    const { files, gate, campaign, moderator, operator, input, calls } =
      fixture();
    const version = house
      ? gate.house(operator, input.id, input.version, 1)
      : input.version;
    gate.review(moderator, input.id, version, true, "ok");
    for (const [index, bytes] of [undefined, Buffer.from("other")].entries()) {
      files.read = () => {
        if (!bytes) throw Error("missing");
        return bytes;
      };
      const result = gate.decide(campaign, {
        ...input,
        version,
        orderId: house ? undefined : input.orderId,
        requestId: `invalid${index}`,
      });
      assert.equal(result.fill, false);
      assert.equal("media" in result, false);
    }
    assert.equal(calls(), 0);
    assert.equal(gate.report(campaign, input.id).impressions, 0);
  });

test("House playback evidence is single-use, bound to the approved version and detached from storage", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { files, gate, campaign, moderator, operator, input, creative } =
    fixture();
  const bytes = Buffer.from(sample);
  files.read = () => bytes;
  const version = gate.house(operator, input.id, input.version, 2);
  gate.review(moderator, input.id, version, true, "ok");
  const ask = (requestId: string) =>
    gate.decide(campaign, { ...input, version, orderId: undefined, requestId });
  const first = ask("one");
  now += 43200000;
  const stale = ask("two");
  assert.ok(first.media && stale.media);
  bytes.fill(0);
  assert.deepEqual(Buffer.from(await first.media.arrayBuffer()), sample);
  assert.equal(first.firstFrame(), true);
  assert.equal(first.firstFrame(), false);
  gate.submit(campaign, creative);
  const oldFrame = stale.firstFrame;
  assert.throws(() => oldFrame());
  assert.deepEqual(
    gate
      .audit(campaign)
      .filter((e) => e.action === "firstFrame")
      .map((e) => e.requestId),
    ["one"],
  );
});

for (const [period, duration] of [
  ["day", 86400000],
  ["week", 604800000],
] as const)
  test(`House ${period} pacing cannot burst, reset on review, or outlive the window`, (t) => {
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    const { gate, campaign, moderator, operator, input, creative, calls } =
      fixture();
    const changed = { ...creative, scope: { ...scope, period } };
    let version = gate.house(
      operator,
      input.id,
      gate.submit(campaign, changed),
      4,
    );
    const review = () =>
      gate.review(moderator, input.id, version, true, "accepted");
    const ask = (requestId: string) =>
      gate.decide(campaign, {
        ...input,
        scope: changed.scope,
        version,
        orderId: undefined,
        requestId,
      }).fill;
    review();
    assert.equal(ask("first"), true);
    assert.equal(ask("burst"), false);
    assert.equal(gate.audit(campaign).at(-1)?.reason, "pacing");
    const switchPeriod = () =>
      gate.submit(campaign, {
        ...changed,
        scope: { ...scope, period: period === "day" ? "week" : "day" },
      });
    assert.throws(switchPeriod, /Moderation refused/);
    assert.equal(gate.report(campaign, input.id).version, version);
    assert.equal(ask("after-refusal"), false);
    version = gate.submit(campaign, {
      ...changed,
      url: "https://pp.example/stream",
    });
    assert.throws(switchPeriod, /Moderation refused/);
    now += duration / 4 - 1;
    review();
    assert.equal(ask("early"), false);
    now++;
    assert.equal(ask("second"), true);
    now += duration / 2;
    assert.equal(ask("late"), true);
    assert.equal(ask("catchup"), false);
    now += duration / 4;
    assert.equal(ask("expired"), false);
    assert.equal(calls(), 0);
  });

test("Paid and house audit records bind each decision to its separate moderator approval", () => {
  const {
    gate,
    campaign,
    moderator,
    operator,
    input,
    creative,
    calls,
    directory,
  } = fixture();
  const houseId = "internal";
  const version = gate.house(
    operator,
    houseId,
    gate.submit(campaign, { ...creative, id: houseId }),
    1,
  );
  const house = {
    ...input,
    version,
    id: houseId,
    orderId: undefined,
    requestId: "own",
  };
  for (const item of [input, house]) {
    assert.equal(
      gate.decide(campaign, { ...item, requestId: `pre${item.requestId}` })
        .fill,
      false,
    );
    gate.review(moderator, item.id, item.version, true, "reviewed");
    assert.equal(gate.decide(campaign, item).fill, true);
  }
  assert.equal(calls(), 1);
  const entries = gate.audit(moderator);
  const reviewer = directory.authorize(moderator, "moderate").user;
  for (const item of [input, house]) {
    const log = entries.filter(
      (e) =>
        e.id === item.id &&
        e.version === item.version &&
        ["approve", "deny", "fill"].includes(e.action),
    );
    assert.deepEqual(
      log.map((e) => e.action),
      ["deny", "approve", "fill"],
    );
    assert.equal(log[1].user, reviewer);
    assert.equal(log[2].house, item === house);
    assert.equal(log[2].orderId, item.orderId);
    assert.equal(log[2].requestId, item.requestId);
  }
});
