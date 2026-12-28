import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  reviewMessage,
  verifiedReview,
} from "../apps/api/ads/period-review.js";
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const review = {
  tenant: "pp-solutions",
  campaign: randomUUID(),
  day: "2025-03-30",
  eventId: randomUUID(),
  occurrence: randomUUID(),
  eventType: "first-frame",
  source: "player",
  mode: "csai",
  atMs: 1000,
  receivedMs: 2000,
  mediaMs: 0,
  eventFrames: 1,
  automated: 0,
  flag: "late",
};
const reason = "Expired reservation. No charge.";
test("only a pinned independent Ed25519 signature over the exact review and exclusion is valid", () => {
  const proof = sign(
    null,
    reviewMessage(review, reason),
    keys.privateKey,
  ).toString("hex");
  assert.ok(verifiedReview(review, reason, proof, publicKey));
  for (const [field, value] of Object.entries(review)) {
    const altered = {
      ...review,
      [field]: typeof value === "string" ? value + "x" : value + 1,
    };
    assert.equal(
      verifiedReview(altered, reason, proof, publicKey),
      false,
      field,
    );
  }
  for (const bad of ["", "  ", reason + "x", "x".repeat(257)])
    assert.equal(verifiedReview(review, bad, proof, publicKey), false);
  for (const key of [
    "",
    publicKey.slice(2),
    keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    generateKeyPairSync("ed25519")
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64"),
  ])
    assert.equal(verifiedReview(review, reason, proof, key), false);
  assert.equal(verifiedReview(review, reason, proof + "00", publicKey), false);
});

import { readDaily } from "../apps/api/ads/daily-audit.js";
test("daily verification counts only signed exclusions, never multiplies amounts or suppresses other controls", async (t) => {
  const prior = process.env.FINANCE_REVIEW_PUBLIC_KEY,
    reportKey = process.env.REPORT_SIGNING_KEY;
  t.after(() => {
    for (const [name, value] of [
      ["FINANCE_REVIEW_PUBLIC_KEY", prior],
      ["REPORT_SIGNING_KEY", reportKey],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.FINANCE_REVIEW_PUBLIC_KEY = publicKey;
  process.env.REPORT_SIGNING_KEY = "a".repeat(64);
  const rows = [review, { ...review, eventId: randomUUID() }].map((event) => ({
    ...event,
    reason,
    proof: sign(null, reviewMessage(event, reason), keys.privateKey).toString(
      "hex",
    ),
    playback: "csai",
    fills: 1,
    holds: 1,
    charges: 1,
    frames: 1,
    starts: 1,
    q1: 0,
    q2: 0,
    q3: 0,
    clicks: 0,
    completions: 0,
    errors: 0,
    reviews: 2,
    expected: 20000,
    debit: 20000,
    unresolved: 0,
    discrepancies: 0,
    daily: 20000,
    balance: 80000,
  }));
  async function read() {
    const queue = rows.slice();
    let closed = false;
    const c = {
      async execute() {
        return {
          resultSet: {
            async getRows() {
              return queue.splice(0, 1);
            },
            async close() {
              closed = true;
            },
          },
        };
      },
    } as unknown as import("oracledb").Connection;
    const result = await readDaily(
      c,
      review.campaign,
      review.tenant,
      review.day,
    );
    assert.ok(closed);
    assert.equal(result.debit, 20000);
    assert.equal(result.csv.trim().split("\r\n").length, 2);
    return result;
  }
  assert.equal((await read()).reconciled, true);
  rows[0].discrepancies = 1;
  assert.equal((await read()).reconciled, false);
  rows[0].discrepancies = 0;
  rows[1].reason = "different";
  const partial = await read();
  assert.equal(partial.reconciled, false);
  assert.equal(partial.csv.split("\r\n")[1].split(",")[14], "1");
  delete process.env.FINANCE_REVIEW_PUBLIC_KEY;
  assert.equal((await read()).csv.split("\r\n")[1].split(",")[14], "2");
});
