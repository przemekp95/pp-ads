import { randomUUID } from "node:crypto";
import type { Signed } from "../../../packages/contracts/break.js";
import { verifyTimeline } from "./hls-timeline.js";

type Timeline = {
  session: string;
  startedAt: number;
  playlist: string;
  signature: string;
  breaks: { end: number; signed?: Signed }[];
};
type RecordState = {
  timeline: Timeline;
  browser: string;
  nonce: string;
  deadline: number;
  floor: number;
};
export function browserId(header: string | undefined) {
  return header?.match(/(?:^|;\s*)pp_ssai=([a-f0-9-]{36})(?:;|$)/)?.[1];
}

// Single-process local profile. No media bytes, database calls or deadline renewal.
export class ResumeCache {
  private readonly records = new Map<string, RecordState>();
  save(timeline: Timeline, browser: string, now = Date.now()) {
    const deadline = Math.min(
      timeline.startedAt + (timeline.breaks.length ? 152000 : 120000),
      ...timeline.breaks.map((b) => b.signed?.context.expires ?? 0),
    );
    if (
      !Number.isSafeInteger(deadline) ||
      deadline <= now ||
      Buffer.byteLength(JSON.stringify(timeline)) > 16384
    )
      return;
    if (this.records.size >= 128)
      for (const [id, row] of this.records)
        if (row.deadline <= now) this.records.delete(id);
    if (this.records.size >= 128 || this.records.has(timeline.session)) return;
    const nonce = randomUUID();
    const entry = {
      timeline: structuredClone(timeline),
      browser,
      nonce,
      deadline,
      floor: 0,
    };
    this.records.set(timeline.session, entry);
    const id = timeline.session;
    setTimeout(() => {
      if ((this.records.get(id)?.deadline ?? Infinity) <= deadline)
        this.records.delete(id);
    }, deadline - now).unref();
    return nonce;
  }
  take(input: unknown, browser: string | undefined, now = Date.now()) {
    const key = input as { session?: string; nonce?: string } | null;
    if (typeof key?.session !== "string" || !browser) return;
    const row = this.records.get(key.session);
    if (
      !row ||
      row.browser !== browser ||
      row.nonce !== key.nonce ||
      now >= row.deadline ||
      !verifyTimeline(row.timeline)
    )
      return;
    // No asynchronous gap between checking and consuming the tab nonce.
    row.nonce = randomUUID();
    return { timeline: row.timeline, nonce: row.nonce, floor: row.floor };
  }
  observe(input: unknown) {
    const receipt = input as (Signed & { event?: { type?: string } }) | null;
    if (
      receipt?.event?.type !== "first-frame" ||
      receipt.context?.evidence !== "ssai"
    )
      return;
    const row = this.records.get(receipt.context.session);
    if (!row) return;
    const prior = row.timeline.breaks.find(
      (slot) =>
        slot.signed &&
        slot.signed.context.occurrence === receipt.context.occurrence &&
        slot.signed.signature === receipt.signature,
    );
    // This is a conservative replay floor, never billing evidence. Advance before awaiting Ads.
    if (prior) row.floor = Math.max(row.floor, prior.end);
  }
}
export const resumes = new ResumeCache();
