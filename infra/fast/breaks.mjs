import { decodeCue, dateRange } from "./scte.mjs";
const wrap = 2 ** 33;
const stepMs = 2000;

// Each recording is shorter than one PTS cycle and shares a single A/B epoch.
function readMarker(clock, packet) {
  if (
    !["A", "B"].includes(packet?.track) ||
    !Number.isSafeInteger(packet.arrivalMs) ||
    packet.arrivalMs < 0 ||
    !Buffer.isBuffer(packet.section)
  )
    return "invalid";
  let cue;
  try {
    cue = decodeCue(packet.section);
  } catch {
    return "invalid";
  }
  const ticks = (cue.pts - clock.pts + wrap) % wrap;
  if (ticks % (stepMs * 90) !== 0 || cue.duration % (stepMs * 90) !== 0)
    return "alignment";
  const at = clock.startMs + ticks / 90;
  if (at < packet.arrivalMs) return "late";
  if (
    cue.duration > 120000 * 90 ||
    at + cue.duration / 90 > clock.startMs + clock.segments * stepMs
  )
    return "bounds";
  return { ...cue, at, packet };
}

// Do not choose an ad window when the feeds disagree at a splice point.
function conflictingStarts(markers) {
  const starts = new Map();
  const conflicts = new Set();
  for (const m of markers) {
    if (m.direction !== "OUT") continue;
    const previous = starts.get(m.at);
    if (
      previous &&
      (previous.id !== m.id ||
        previous.duration !== m.duration ||
        previous.kind !== m.kind)
    )
      conflicts.add(m.at);
    starts.set(m.at, m);
  }
  return conflicts;
}

export function compileBreaks(clock, packets) {
  const { startMs, pts, segments } = clock;
  if (
    !Number.isSafeInteger(startMs) ||
    startMs < 0 ||
    startMs > 253402214399999 ||
    startMs % stepMs !== 0 ||
    !Number.isInteger(pts) ||
    pts < 0 ||
    pts >= wrap ||
    !Number.isInteger(segments) ||
    segments < 1 ||
    segments > 43200 ||
    packets.length > 200000
  )
    throw new RangeError("Invalid broadcast window");
  const rejected = {};
  function reject(key) {
    rejected[key] = (rejected[key] ?? 0) + 1;
  }
  const markers = [];
  for (const packet of packets) {
    const marker = readMarker(clock, packet);
    if (typeof marker === "string") reject(marker);
    else markers.push(marker);
  }
  markers.sort(
    (a, b) =>
      a.at - b.at ||
      Number(a.direction === "OUT") - Number(b.direction === "OUT") ||
      a.packet.arrivalMs - b.packet.arrivalMs ||
      a.packet.track.localeCompare(b.packet.track),
  );
  const conflicts = conflictingStarts(markers);
  const breaks = [];
  let last;
  for (const m of markers) {
    if (m.direction === "IN") {
      if (
        !last ||
        last.cue.id !== m.id ||
        last.cue.kind !== m.kind ||
        last.inside ||
        m.at <= last.startMs ||
        m.at > last.endMs
      ) {
        reject("unpaired");
        continue;
      }
      last.endMs = m.at;
      last.inside = m.packet.section;
      continue;
    }
    if (conflicts.has(m.at)) {
      reject("conflict");
      continue;
    }
    if (last && m.at < last.endMs) {
      reject(
        last.startMs === m.at && last.cue.id === m.id ? "duplicate" : "overlap",
      );
      continue;
    }
    last = {
      id: "pp-" + m.id + "-" + m.at,
      cue: m,
      out: m.packet.section,
      startMs: m.at,
      endMs: m.at + m.duration / 90,
    };
    breaks.push(last);
  }
  return {
    breaks: breaks.map((b) => ({
      id: b.id,
      startMs: b.startMs,
      endMs: b.endMs,
      track: b.cue.packet.track,
      tag: dateRange(b),
    })),
    rejected,
  };
}
