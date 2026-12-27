import { spawnSync } from "node:child_process";

// Known synthetic encoder palette, sampled above the moving overlay.
function picture(r, g, b) {
  if (b > 180 && r < 50 && g < 50) return "vod";
  if (r > 180 && g < 50 && b < 50) return "A";
  if (r > 180 && g > 180 && b < 50) return "B";
  if ([r, g, b].every((v) => Math.abs(v - 128) < 12)) return "slate";
  return "unknown";
}

export function decode(input, index = 0) {
  const run = spawnSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-xerror",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-f",
      "mpegts",
      "-i",
      "pipe:0",
      "-map",
      "0:v:0",
      "-vf",
      "crop=2:2:0:0",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "rgb24",
      "-threads",
      "1",
      "-f",
      "rawvideo",
      "pipe:1",
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "s16le",
      "pipe:3",
    ],
    { input, stdio: ["pipe", "pipe", "pipe", "pipe"], timeout: 5000 },
  );
  if (run.error) throw run.error;
  if (run.status !== 0) return [];
  const video = run.stdout,
    audio = run.output[3];
  if (video.length !== 48 * 12) return [];
  // AAC frames span 1024 samples, so every fourth group includes one 93-frame TS.
  const boundary = (n) => 1024 * Math.round((n * 96000) / 1024);
  const requiredBytes = 2 * (boundary(index + 1) - boundary(index));
  return [0, 1].map((second) => {
    const colors = new Set();
    for (let i = second * 288; i < (second + 1) * 288; i += 12)
      colors.add(picture(video[i], video[i + 1], video[i + 2]));
    const pcm = audio.subarray(second * 96000, (second + 1) * 96000);
    const label = colors.size === 1 ? [...colors][0] : "mixed";
    const hz = { A: 440, B: 660, vod: 330, slate: 220 }[label];
    let active = 0,
      cycles = 0,
      low = false;
    for (let i = 0; i < pcm.length; i += 2) {
      const value = pcm.readInt16LE(i);
      if (Math.abs(value) > 100) active++;
      if (value < -500) low = true;
      if (low && value > 500) {
        cycles++;
        low = false;
      }
    }
    // Allow AAC priming at each 2 s boundary.
    return {
      picture: label,
      sound:
        audio.length >= requiredBytes &&
        active > 38400 &&
        Math.abs(cycles - hz) < hz * 0.1,
    };
  });
}

export function compare(slot, event, samples) {
  return [0, 1].map((i) => {
    if (!event || event.id !== slot.id || event.kind !== slot.kind)
      return "epg";

    if (
      !Number.isSafeInteger(event.issuedMs) ||
      Math.abs(event.issuedMs - slot.startMs) > 2000
    )
      return "drift";
    if (!samples[i]) return "missing";
    if (samples[i].picture === "slate")
      return samples[i].sound ? "slate" : "audio";
    if (
      !["A", "B"].includes(event.source) ||
      samples[i].picture !== (slot.kind === "vod" ? "vod" : event.source)
    )
      return "picture";
    return samples[i].sound ? "ok" : "audio";
  });
}

export function probe(slots, track, events, manifest, read, window) {
  const fromMs = window ? window.fromMs : slots[0].startMs;
  const until = window
    ? fromMs + 2000 * window.maxSegments
    : slots.at(-1).endMs;
  if (
    !Number.isSafeInteger(fromMs) ||
    !Number.isSafeInteger(until) ||
    until <= fromMs ||
    fromMs < slots[0].startMs ||
    (fromMs - slots[0].startMs) % 2000 ||
    until > slots.at(-1).endMs ||
    (window &&
      (!Number.isInteger(window.maxSegments) || window.maxSegments > 360))
  )
    throw RangeError("archive window");
  const lines = manifest.trim().split(/\r?\n/);
  const files = lines.flatMap((line, i) =>
    line && !line.startsWith("#") ? [i] : [],
  );
  const rows = [];
  for (const slot of slots) {
    if (slot.startMs >= until) break;
    for (
      let startMs = Math.max(slot.startMs, fromMs);
      startMs < Math.min(slot.endMs, until);
      startMs += 2000
    ) {
      const index = rows.length;
      if (startMs !== fromMs + index * 2000)
        throw RangeError("EPG gap or collision");
      const event = events[index];
      const i = files[index];
      const published =
        lines[i] === index + ".ts" &&
        Number(lines[i - 1]?.match(/^#EXTINF:([\d.]+),$/)?.[1]) === 2 &&
        lines[i - 2] ===
          "#EXT-X-PROGRAM-DATE-TIME:" + new Date(startMs).toISOString();
      const valid =
        event?.index === index &&
        event.track === track &&
        event.startMs === startMs &&
        event.endMs === startMs + 2000;
      const bytes = published ? read(lines[i]) : null;
      const samples = bytes ? decode(bytes, index) : [];
      const verdict = published
        ? compare({ ...slot, startMs }, valid ? event : null, samples)
        : ["manifest", "manifest"];
      rows.push({
        index,
        startMs,
        id: slot.id,
        kind: slot.kind,
        issuedMs: event?.issuedMs,
        driftMs: event?.issuedMs - startMs,
        source: event?.source,
        samples,
        verdict,
      });
    }
  }
  if (rows.length * 2000 !== until - fromMs) throw RangeError("EPG length");
  const seconds = rows.flatMap((row) => row.verdict);
  return {
    track,
    rows,
    total: seconds.length,
    good: seconds.filter((s) => s === "ok").length,
    chart: seconds.map((s) => (s === "ok" ? "+" : "x")).join(""),
    aligned:
      events.length === rows.length &&
      files.length === rows.length &&
      lines[0] === "#EXTM3U",
  };
}
