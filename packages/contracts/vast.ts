import { impressionUrl } from "./index.js";
import { isFill, type Result } from "./break.js";

type Fill = Extract<Result, { fill: true }>;
const events = [
  "start",
  "firstQuartile",
  "midpoint",
  "thirdQuartile",
  "complete",
] as const;
function inline(origin: string, token: string, selected?: Fill) {
  if (selected !== undefined && !isFill(selected))
    throw Error("Invalid decision");
  const url = new URL(origin);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.origin !== origin ||
    /[<>&"']/.test(origin)
  )
    throw Error("Invalid origin");
  const impression = impressionUrl(origin + "/api/impression/" + token, origin);
  const track = origin + "/api/events/" + token + "/";
  return {
    token,
    impression: selected ? origin + "/api/v1/decisions/confirm" : impression,
    media: origin + (selected ? "/api/v1/decisions/media" : "/media/spot.webm"),
    durationSeconds: 10,
    error: track + "error",
    clickThrough: origin + "/#stream",
    clickTracking: track + "click",
    tracking: events.map((event) => ({ event, url: track + event })),
  };
}
export function vastXml(origin: string, token: string, selected?: Fill) {
  const ad = inline(origin, token, selected);
  return `<VAST version="4.3" xmlns="http://www.iab.com/VAST">
<Ad id="${selected?.campaign ?? "1"}"><InLine>
<AdSystem version="1">PP Ads</AdSystem>
<Error>${ad.error}</Error>
<Impression>${ad.impression}</Impression>
<AdServingId>${ad.token}</AdServingId>
<AdTitle>PP Solutions</AdTitle>
<Creatives><Creative id="${selected?.spot ?? "1"}"><Linear>
<TrackingEvents>${ad.tracking.map(({ event, url }) => `<Tracking event="${event}">${url}</Tracking>`).join("")}</TrackingEvents>
<Duration>00:00:10</Duration>
<MediaFiles><MediaFile delivery="progressive" type="video/webm" width="960" height="540">${ad.media}</MediaFile></MediaFiles>
<VideoClicks><ClickTracking>${ad.clickTracking}</ClickTracking><ClickThrough>${ad.clickThrough}</ClickThrough></VideoClicks>
</Linear><UniversalAdId idRegistry="unknown">unknown</UniversalAdId>
</Creative></Creatives></InLine></Ad></VAST>`;
}

function offset(seconds: number) {
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export function vmapXml(midSeconds: number, durationSeconds: number) {
  if (
    !Number.isSafeInteger(midSeconds) ||
    !Number.isSafeInteger(durationSeconds) ||
    midSeconds <= 0 ||
    midSeconds >= durationSeconds ||
    durationSeconds >= 86400
  )
    throw Error("Invalid schedule");
  return `<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
<vmap:AdBreak breakId="pre-roll" breakType="linear" timeOffset="start"/>
<vmap:AdBreak breakId="mid-roll" breakType="linear" timeOffset="${offset(midSeconds)}"/>
<vmap:AdBreak breakId="post-roll" breakType="linear" timeOffset="end"/>
</vmap:VMAP>`;
}

// Only our exact serialization is accepted. No untrusted markup reaches the DOM.
function check(xml: string, expected: string) {
  if (xml !== expected) throw Error("Unsupported XML profile");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw Error("Malformed XML");
}
export function parseVast(
  xml: string,
  origin: string,
  expected?: { occurrence: string; selected: Fill },
) {
  if (xml.length > 8192) throw Error("Oversized VAST");
  const token = xml.match(/<AdServingId>([a-f0-9-]{36})<\/AdServingId>/i)?.[1];
  if (!token) throw Error("Missing token");
  if (
    expected !== undefined &&
    (!isFill(expected?.selected) || token !== expected.occurrence)
  )
    throw Error("Unexpected decision");
  const selected = expected?.selected;
  check(xml, vastXml(origin, token, selected));
  return inline(origin, token, selected);
}
export function parseVmap(xml: string, durationSeconds: number) {
  if (xml.length > 2048) throw Error("Oversized VMAP");
  const match = xml.match(/timeOffset="(\d\d):(\d\d):(\d\d)"/);
  if (!match) throw Error("Missing offset");
  const midSeconds =
    Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  check(xml, vmapXml(midSeconds, durationSeconds));
  return { midSeconds };
}
