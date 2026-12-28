import { createPublicKey, verify } from "node:crypto";
import db from "oracledb";
import { lockedTime, oracleMillis } from "./clock.js";

export async function provisionReviews(create: (sql: string) => Promise<void>) {
  await create(`create table if not exists ad_review_exclusion(
 event_id varchar2(36) primary key references ad_playback_event(event_id),
 justification varchar2(256 char) not null,proof_hex varchar2(128) not null,
 recorded_ms number(16) not null)`);
  await create(`create trigger if not exists ad_review_sealed before update or delete on ad_review_exclusion
 begin raise_application_error(-20133,'Append only'); end;`);
  await create(`create trigger if not exists ad_review_original before update or delete on ad_playback_event for each row
 begin if :old.verdict='review' or :new.verdict='review' then raise_application_error(-20133,'Append only'); end if; end;`);
}
export type Evidence = {
  tenant: string;
  campaign: string;
  day: string;
  eventId: string;
  occurrence: string;
  eventType: string;
  source: string;
  mode: string;
  atMs: number;
  receivedMs: number;
  mediaMs: number;
  eventFrames: number;
  automated: number;
  flag: string;
};
export function reviewMessage(e: Evidence, reason: string) {
  if (
    typeof reason !== "string" ||
    !reason.trim() ||
    reason.length > 256 ||
    !e.flag
  )
    throw Error("Invalid exclusion");
  return Buffer.from(
    JSON.stringify([
      "pp-ads.review.exclude.v1",
      e.tenant,
      e.campaign,
      e.day,
      e.eventId,
      e.occurrence,
      e.eventType,
      e.source,
      e.mode,
      e.atMs,
      e.receivedMs,
      e.mediaMs,
      e.eventFrames,
      e.automated,
      e.flag,
      reason,
    ]),
  );
}
export function verifiedReview(
  e: Evidence,
  reason: string,
  proof: string,
  pin = process.env.FINANCE_REVIEW_PUBLIC_KEY,
) {
  if (!pin || typeof proof !== "string" || !/^[a-f0-9]{128}$/.test(proof))
    return false;
  try {
    const key = createPublicKey({
      key: Buffer.from(pin, "base64"),
      format: "der",
      type: "spki",
    });
    return (
      key.asymmetricKeyType === "ed25519" &&
      key.export({ type: "spki", format: "der" }).toString("base64") === pin &&
      verify(null, reviewMessage(e, reason), key, Buffer.from(proof, "hex"))
    );
  } catch {
    return false;
  }
}

// Aliases shared by the independent operator and the daily snapshot.
export const evidenceFields = `e.event_id "eventId",e.occurrence "occurrence",e.event_type "eventType",e.source_kind "source",
 e.playback_mode "mode",e.at_ms "atMs",e.received_ms "receivedMs",e.media_ms "mediaMs",
 e.frames "eventFrames",e.automated "automated",e.reason "flag",x.justification "reason",x.proof_hex "proof",x.recorded_ms "recordedMs"`;
export type ReviewRow = Omit<Evidence, "campaign" | "tenant" | "day"> & {
  reason: string | null;
  proof: string | null;
  recordedMs: number | null;
};
export async function reviewHistory(
  c: db.Connection,
  campaign: string,
  day: string,
  eventId?: string,
) {
  const { rows } = await c.execute<ReviewRow>(
    `select ${evidenceFields} from ad_playback_event e
 join ad_hold h on h.occurrence=e.occurrence join house_campaign t on t.id=h.campaign_id
 left join ad_review_exclusion x on x.event_id=e.event_id
 where t.tenant_id='pp-solutions' and h.campaign_id=:campaign and h.day_key=:dayKey and e.verdict='review'
 ${eventId ? "and e.event_id=:eid" : ""} order by e.received_ms,e.event_id`,
    { campaign, dayKey: day, ...(eventId ? { eid: eventId } : {}) },
    { outFormat: db.OUT_FORMAT_OBJECT },
  );
  return (rows ?? []).map(({ reason, proof, recordedMs, ...row }) => {
    const event = { tenant: "pp-solutions", campaign, day, ...row };
    return {
      event,
      reason,
      proof,
      recordedMs,
      excluded: verifiedReview(event, reason ?? "", proof ?? ""),
    };
  });
}
export async function excludeReview(
  c: db.Connection,
  {
    campaign,
    day,
    eventId,
    reason,
    proof,
  }: {
    campaign: string;
    day: string;
    eventId: string;
    reason: string;
    proof: string;
  },
) {
  if (typeof eventId !== "string" || !eventId) throw Error("Missing review");
  const { ownerId } = await lockedTime(c, campaign, 2);
  if (ownerId !== "pp-solutions") throw Error("Missing review");
  const [review] = await reviewHistory(c, campaign, day, eventId);
  if (!review || !verifiedReview(review.event, reason, proof))
    throw Error("Invalid review approval");
  if (review.proof !== null) {
    if (review.reason !== reason || review.proof !== proof)
      throw Error("Already resolved");
    return { duplicate: true };
  }
  const result = await c.execute(
    `insert into ad_review_exclusion(event_id,justification,proof_hex,recorded_ms)
 select :eid,:reason,:proof,${oracleMillis} from dual
 where not exists(select 1 from ad_closed_day where campaign_id=:campaign and day_key=:dayKey)`,
    { eid: eventId, reason, proof, campaign, dayKey: day },
  );
  if (result.rowsAffected !== 1) throw Error("Closed period");
  return { duplicate: false };
}
