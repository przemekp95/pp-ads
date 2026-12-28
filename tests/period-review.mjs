import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  reviewMessage,
  excludeReview,
  reviewHistory,
} from "../dist/apps/api/ads/period-review.js";
import {
  closeDay,
  closedStatement,
} from "../dist/apps/api/ads/period-close.js";
import { readDaily } from "../dist/apps/api/ads/daily-audit.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { seedCampaign } from "./ads-fixture.mjs";

export async function reviewTrial() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pin = publicKey
    .export({ format: "der", type: "spki" })
    .toString("base64");
  process.env.FINANCE_REVIEW_PUBLIC_KEY = pin;
  const campaign = randomUUID(),
    occ = randomUUID(),
    day = "2025-03-30",
    stamp = Date.parse(day + "T10:00:00Z");
  async function late(c) {
    await c.execute(
      `insert into ad_playback_event(event_id,occurrence,event_type,source_kind,playback_mode,at_ms,received_ms,media_ms,frames,automated,verdict,reason)
values(:eid,:occ,'first-frame','player','csai',:stamp,:stamp,0,1,0,'review','late')`,
      { eid: randomUUID(), occ, stamp: stamp + 70000 },
    );
  }
  await transaction(async (c) => {
    const outcome = await seedCampaign(c, campaign);
    await c.execute(
      "insert into ad_choice(occurrence,fingerprint,outcome,reason) values(:occ,'fixture',:outcome,'selected')",
      { occ, outcome },
    );
    await c.execute(
      "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms,state) values(:occ,:campaign,1,20000,:dayKey,:stamp,:expires,'released')",
      { occ, campaign, dayKey: day, stamp, expires: stamp + 60000 },
    );
    await c.execute(
      "insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms) values(:occ,'released',0,:stamp)",
      { occ, stamp: stamp + 60000 },
    );
    await late(c);
    await late(c);
  });
  const live = () =>
    transaction((c) => readDaily(c, campaign, "pp-solutions", day));
  const history = () => transaction((c) => reviewHistory(c, campaign, day));
  const close = () => transaction((c) => closeDay(c, campaign, day));
  const submit = (request) => transaction((c) => excludeReview(c, request));
  function approve({ event }, reason = "Late frame after release") {
    return {
      campaign,
      day,
      eventId: event.eventId,
      reason,
      proof: sign(null, reviewMessage(event, reason), privateKey).toString(
        "hex",
      ),
    };
  }
  const original = await history();
  assert.equal(original.length, 2);
  const [a, b] = original.map((r) => approve(r));
  await assert.rejects(close(), /unreconciled/);
  await assert.rejects(submit({ ...a, eventId: b.eventId }), /approval/);
  await assert.rejects(submit({ ...a, reason: "changed" }), /approval/);
  const results = await Promise.all([submit(a), submit(a)]);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  await assert.rejects(submit(approve(original[0], "conflict")), /resolved/);
  assert.equal((await live()).reconciled, false);
  await assert.rejects(close(), /unreconciled/);
  await submit(b);
  const approved = await history();
  assert.deepEqual(
    approved.map((r) => r.event),
    original.map((r) => r.event),
  );
  assert.ok(approved.every((r) => r.excluded && r.recordedMs > 0));
  delete process.env.FINANCE_REVIEW_PUBLIC_KEY;
  assert.equal((await live()).reconciled, false);
  await assert.rejects(close(), /unreconciled/);
  process.env.FINANCE_REVIEW_PUBLIC_KEY = pin;
  const reviewed = await live();
  assert.equal(reviewed.reconciled, true);
  assert.equal(reviewed.debit, 0);
  assert.equal(reviewed.balance, 100000);
  assert.match(reviewed.csv, /unknown,1,1,0,0,/);
  for (const sql of [
    "delete from ad_review_exclusion",
    "update ad_playback_event set reason='x' where verdict='review'",
  ]) {
    await assert.rejects(
      transaction((c) => c.execute(sql)),
      /Append only/,
    );
  }
  assert.equal(await close(), reviewed.sha256);
  await transaction(late);
  const last = (await history()).find((r) => !r.excluded);
  await assert.rejects(submit(approve(last)), /Closed period/);
  assert.equal(
    (await transaction((c) => closedStatement(c, campaign, day))).sha256,
    reviewed.sha256,
  );
  return {
    excluded: approved.length,
    lateDebit: reviewed.debit,
    replay: true,
    postCloseBlocked: true,
  };
}
