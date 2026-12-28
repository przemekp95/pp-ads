import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { companyFixture } from "../apps/api/c1/company.js";
import { CompanyResources } from "../apps/api/c1/resources.js";
import { Moderation, sampleCreative } from "../apps/api/c1/moderation.js";
import { Quotes } from "../apps/api/c1/quotes.js";

test("C1 pilot separates identical asset IDs and gates each covered decision", (t) => {
  const root = mkdtempSync(join(tmpdir(), "c1-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const a = companyFixture(),
    b = companyFixture("beta", a.directory);
  const files = new CompanyResources(a.directory, root);
  const q = new Quotes(a.directory, () => Date.UTC(2026, 0), 2300);
  const sample = Buffer.from("synthetic unit test spot");
  const pin = createHash("sha256").update(sample).digest("hex");
  const real = process.env.C1_VERIFY_SPOT === "1";
  const gate = new Moderation(a.directory, q, files, real ? undefined : pin);
  const scope = {
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
  } as const;
  const creative = sampleCreative(scope);
  const { id } = creative;
  files.put(b.campaign, id, Buffer.from("other"));
  const digest = (actor: typeof a.campaign) =>
    createHash("sha256").update(files.read(actor, id)).digest("hex");
  assert.throws(() => digest(a.campaign));
  assert.notEqual(digest(b.campaign), creative.spot);
  if (real) {
    files.put(a.campaign, id, readFileSync(".local/media/spot.webm"));
    assert.equal(digest(a.campaign), creative.spot);
    t.diagnostic("asset SHA-256 verified");
  } else {
    creative.spot = pin;
    files.put(a.campaign, id, sample);
  }
  const version = gate.submit(a.campaign, creative);
  const offer = q.quote(a.campaign, { ...scope, net: 10000 });
  const order = q.accept(a.finance, {
    quoteId: offer.id,
    version: offer.version,
    key: "once",
  });
  q.reprice(a.operator, scope, 2600);
  assert.equal(order.quote.cpm, 2500);
  const decide = (requestId: string) =>
    gate.decide(a.campaign, {
      id,
      scope,
      context: "orbita",
      version,
      requestId,
      orderId: order.id,
    }).fill;
  assert.equal(decide("unreviewed"), false);
  gate.review(a.moderator, id, version, true, "ok");
  assert.equal(decide("uncovered"), false);
  q.cover(a.operator, order.id, order.quote.gross);
  assert.equal(decide("covered"), true);
  assert.equal(decide("covered"), false);
  a.directory.approve(a.operator, "industry", false);
  assert.throws(() => decide("suspended"));
});
