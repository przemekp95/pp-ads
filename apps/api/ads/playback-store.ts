import { ConflictException, NotFoundException } from "@nestjs/common";
import type db from "oracledb";
import type { BreakContext } from "../../../packages/contracts/break.js";
import { classify, type PlaybackEvent } from "./playback-event.js";
import { lockedTime } from "./clock.js";
import { recordSettlement } from "./ledger.js";

type Verdict = "accepted" | "review" | "duplicate";
export async function recordPlayback(
  c: db.Connection,
  campaign: string,
  context: BreakContext,
  event: PlaybackEvent,
) {
  const occ = context.occurrence;
  // Share one serialization point with explicit release and the expiry worker.
  const { stamp, ownerId } = await lockedTime(c, campaign, 2);
  const binds = {
    occ,
    id: event.id,
    kind: event.type,
    sourceKind: event.source,
    modeName: event.mode,
    millis: event.atMs,
    mediaMs: event.mediaMs,
    frames: event.frames,
    automated: Number(event.automated),
  };
  const prior = (
    await c.execute<[Verdict, string | null, number]>(
      `select verdict,reason,case when occurrence=:occ and event_type=:kind and source_kind=:sourceKind and playback_mode=:modeName and at_ms=:millis and media_ms=:mediaMs and frames=:frames and automated=:automated then 1 else 0 end from ad_playback_event where event_id=:id`,
      binds,
    )
  ).rows?.[0];
  if (prior) {
    if (prior[2] !== 1) throw new ConflictException();
    return { verdict: prior[0], reason: prior[1], duplicate: true };
  }
  const row = (
    await c.execute<
      [
        number,
        number,
        string,
        number | null,
        number | null,
        number | null,
        number | null,
        number,
        number,
        number,
      ]
    >(
      `select h.created_ms,h.expires_ms,h.state,
 max(case when p.event_type='first-frame' then p.at_ms end),
 max(case when p.event_type='start' then p.at_ms end),
 max(case when p.event_type in ('q1','q2','q3','complete') then p.media_ms end),
 max(case when p.event_type in ('q1','q2','q3','complete') then p.at_ms end),
 nvl(max(case when p.event_type in ('first-frame','start','q1','q2','q3','complete') then p.frames end),0),
 max(case p.event_type when 'q1' then 1 when 'q2' then 2 when 'q3' then 3 when 'complete' then 4 else 0 end),
 count(case when p.event_type=:kind then 1 end)
 from ad_hold h left join ad_playback_event p on p.occurrence=h.occurrence and p.verdict='accepted'
 where h.occurrence=:occ and h.campaign_id=:campaign
 group by h.created_ms,h.expires_ms,h.state`,
      { kind: event.type, occ, campaign },
    )
  ).rows?.[0];
  if (!row) throw new NotFoundException();
  const [
    created,
    expires,
    state,
    confirmed,
    started,
    previous,
    previousAt,
    lastFrames,
    lastRank,
    alreadyAccepted,
  ] = row;
  const synthetic =
    process.env.PP_PROFILE === "local" &&
    process.env.PP_ALLOW_SYNTHETIC_PLAYER === "1";
  let reason = classify(
    event,
    {
      created,
      expires: Math.min(expires, context.expires),
      state,
      confirmed,
      started,
      previous,
      previousAt,
      lastFrames,
      lastRank,
      ssaiStart: context.ssaiStart,
      ssaiOffset: context.ssaiOffset,
      now: stamp,
      duration: context.maxSeconds * 1000,
      mode: context.evidence ?? "",
    },
    synthetic,
  );
  let verdict: Verdict = alreadyAccepted
    ? "duplicate"
    : reason
      ? "review"
      : "accepted";
  if (verdict === "accepted" && event.type === "first-frame") {
    try {
      if (await recordSettlement(c, campaign, occ, "spent"))
        throw Error("Settlement without evidence");
    } catch (error) {
      // The Oracle deadline may have passed since the initial clock sample.
      if (!(error instanceof ConflictException)) throw error;
      verdict = "review";
      reason = "late";
    }
  }
  if (verdict === "accepted" && event.type === "complete") {
    await c.execute(
      `insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
 values('AdCompleted:'||:occ,:ownerId,:campaign,:occ,'AdCompleted',:stamp)`,
      { occ, ownerId, campaign, stamp },
    );
  }
  try {
    await c.execute(
      `insert into ad_playback_event(event_id,occurrence,event_type,source_kind,playback_mode,at_ms,received_ms,media_ms,frames,automated,verdict,reason)
 values(:id,:occ,:kind,:sourceKind,:modeName,:millis,:stamp,:mediaMs,:frames,:automated,:verdict,:reason)`,
      { ...binds, stamp, verdict, reason },
    );
  } catch (error) {
    if ((error as db.DBError).errorNum === 1) throw new ConflictException();
    throw error;
  }
  return { verdict, reason, duplicate: verdict === "duplicate" };
}
