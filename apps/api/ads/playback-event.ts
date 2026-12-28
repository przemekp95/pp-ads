import { provisionReviews } from "./period-review.js";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type db from "oracledb";
import type { Signed } from "../../../packages/contracts/break.js";
import { verify } from "../../../packages/contracts/sign.js";
import { missingObjects } from "./bootstrap.js";

const kinds = [
  "first-frame",
  "start",
  "q1",
  "q2",
  "q3",
  "complete",
  "click",
  "error",
  "segment",
  "manifest",
  "prefetch",
];
export type PlaybackEvent = {
  id: string;
  type: string;
  source: string;
  mode: string;
  automated: boolean;
  frames: number;
  mediaMs: number;
  atMs: number;
};
type Snapshot = {
  created: number;
  expires: number;
  now: number;
  state: string;
  duration: number;
  mode: string;
  started: number | null;
  confirmed: number | null;
  previous: number | null;
  previousAt: number | null;
  ssaiStart?: number;
  ssaiOffset?: number;
  lastFrames?: number;
  lastRank?: number;
};
export async function migratePlayback(c: db.Connection) {
  const create = await missingObjects(c);
  await create(`create table if not exists ad_playback_event(
 event_id varchar2(36) primary key,
 occurrence varchar2(36) not null references ad_hold(occurrence),
 event_type varchar2(24) not null check(event_type in ('first-frame','start','q1','q2','q3','complete','click','error','segment','manifest','prefetch')),
 source_kind varchar2(12) not null check(source_kind in ('player','server')),
 playback_mode varchar2(8) not null check(playback_mode in ('csai','ssai')),
 at_ms number(16) not null,received_ms number(16) not null,
 media_ms number(10) not null check(media_ms>=0),frames number(10) not null check(frames>=0),
 automated number(1) not null check(automated in (0,1)),
 verdict varchar2(16) not null check(verdict in ('accepted','review','duplicate')),
 reason varchar2(40),
 accepted_kind generated always as (case when verdict='accepted' then event_type end) virtual,
 accepted_occ generated always as (case when verdict='accepted' then occurrence end) virtual,
 unique(accepted_occ,accepted_kind)
 )`);
  await create(
    "create index if not exists ad_playback_hold on ad_playback_event(occurrence,event_type,verdict)",
  );
  await provisionReviews(create);
}
export function unpack(input: Signed, expected?: string) {
  const now = Date.now();
  if (
    !input ||
    typeof input !== "object" ||
    Object.keys(input).length !== 3 ||
    !("event" in input)
  )
    throw new ForbiddenException();
  const { context, signature } = input;
  const ticket = { context, signature };
  try {
    // Up to one day of late reports can be authenticated for review only.
    if (!context.evidence || context.expires < now - 86400000) throw Error();
    verify(ticket, process.env.ISSUER_KEY, Math.min(now, context.expires - 1));
  } catch {
    throw new ForbiddenException();
  }
  const e = input.event as PlaybackEvent;
  if (
    !e ||
    typeof e !== "object" ||
    Object.keys(e).length !== 8 ||
    typeof e.id !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      e.id,
    ) ||
    !kinds.includes(e.type) ||
    (expected ? e.type !== expected : e.type === "first-frame") ||
    !["player", "server"].includes(e.source) ||
    !["csai", "ssai"].includes(e.mode) ||
    typeof e.automated !== "boolean" ||
    !Number.isSafeInteger(e.atMs) ||
    e.atMs < 0 ||
    ![e.frames, e.mediaMs].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 9999999999,
    )
  )
    throw new BadRequestException();
  return { ticket, event: e };
}
export function classify(e: PlaybackEvent, s: Snapshot, synthetic = false) {
  if (e.mode !== s.mode) return "mode-mismatch";
  if (e.source !== "player") return "server-signal";
  if (e.automated && !synthetic) return "automation";
  if (s.state === "released" || s.now >= s.expires || e.atMs >= s.expires)
    return "late";
  if (e.atMs < s.created || e.atMs > s.now + 1000 || s.now - e.atMs > 15000)
    return "clock";
  if (["manifest", "segment", "prefetch", "error"].includes(e.type))
    return null;
  if (!e.frames || e.mediaMs > s.duration + 250) return "frame";
  const rate = synthetic && e.automated ? 8 : 1;
  if (s.mode === "ssai") {
    if (s.ssaiStart === undefined || s.ssaiOffset === undefined)
      return "before-slot";
    const earliest = s.ssaiStart + (s.ssaiOffset * 1000) / rate;
    if (Math.min(e.atMs, s.now) < earliest) return "before-slot";
  }
  if (e.type === "first-frame") return e.mediaMs <= 1000 ? null : "late-frame";
  if (s.confirmed === null || e.atMs < s.confirmed) return "before-frame";
  if (e.type === "start") return e.mediaMs <= 1000 ? null : "late-start";
  if (e.type === "click") return null;
  if (s.started === null || e.atMs < s.started) return "before-start";
  const fraction = (
    { q1: 0.25, q2: 0.5, q3: 0.75, complete: 1 } as Record<string, number>
  )[e.type];
  // The first presented frame can lag the beginning of a spot by up to
  // one second. Allow 250 ms of sampling uncertainty at each threshold.
  if (
    e.frames <= (s.lastFrames ?? 0) ||
    e.atMs <= (s.previousAt ?? s.started) ||
    fraction * 4 <= (s.lastRank ?? 0) ||
    (Math.min(e.atMs, s.now) - s.started) * rate + 1250 < s.duration * fraction
  )
    return "order";
  if (
    e.mediaMs + 250 < s.duration * fraction ||
    e.mediaMs < (s.previous ?? 0) ||
    e.atMs < (s.previousAt ?? 0)
  )
    return "order";
  return null;
}
