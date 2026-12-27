import { execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import {
  mkdirSync,
  rmSync,
  renameSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { approve } from "./schedule.mjs";
const execute = promisify(execFile);
const tracks = ["r1a", "r1b", "r2a", "r2b"];
const inputs = {
  A: ["red", 440],
  B: ["yellow", 660],
  vod: ["blue", 330],
  slate: ["gray", 220],
};
function publish(path, data) {
  writeFileSync(path + ".tmp", data);
  renameSync(path + ".tmp", path);
}
async function encode(input, path, options = []) {
  await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      "-y",
      "-filter_threads",
      "1",
      ...input,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-threads",
      "1",
      "-g",
      "48",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-ar",
      "48000",
      "-ac",
      "1",
      ...options,
      "-mpegts_flags",
      "+initial_discontinuity",
      "-muxdelay",
      "0",
      "-f",
      "mpegts",
      path + ".tmp",
    ],
    { timeout: 5000 },
  );
  renameSync(path + ".tmp", path);
}
async function generate(dir, name, index) {
  const [color, hz] = inputs[name];
  const video =
    "color=" +
    color +
    ":s=320x180:r=24:d=2,drawtext=text=" +
    name +
    "-" +
    index +
    ":fontsize=32:fontcolor=white:x=120*t:y=110:box=1:boxcolor=black";
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      video,
      "-f",
      "lavfi",
      "-i",
      "sine=f=" + hz + ":r=48000:d=2",
    ],
    dir + "/inputs/" + name + ".ts",
  );
}
export async function prepareSources(dir) {
  mkdirSync(dir + "/inputs", { recursive: true });
  await settle(["vod", "slate"].map((name) => generate(dir, name, 0)));
}
const header =
  "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:EVENT\n";
async function emit(
  { dir, index, slot, startMs, select, onFault, last },
  channel,
) {
  const { track, events } = channel;
  let source = await select({ index, slot, track });
  if (!["A", "B", "slate"].includes(source)) throw Error("invalid source");
  const input = source === "slate" || slot.kind === "live" ? source : "vod";
  const path = dir + "/" + track + "/";
  // Quantize audio on the global AAC grid, allowing for one frame of encoder priming.
  const frame = Math.round((index * 96000) / 1024);
  const count = Math.round(((index + 1) * 96000) / 1024) - frame;
  const shift = 1024 * (frame + 1) - index * 96000;
  const render = (name) =>
    encode(
      ["-threads", "1", "-i", dir + "/inputs/" + name + ".ts"],
      path + index + ".ts",
      [
        "-vf",
        "setpts=PTS-STARTPTS",
        "-af",
        "atrim=end_sample=" +
          (count - 1) * 1024 +
          ",asetpts=PTS-STARTPTS+" +
          shift,
        "-output_ts_offset",
        String(2 * index + 1),
      ],
    );
  try {
    await render(input);
  } catch (error) {
    if (input === "slate") throw error;
    source = "slate";
    await onFault?.({ track, index });
    await render(source);
  }
  if (index) channel.manifest += "#EXT-X-DISCONTINUITY\n";
  channel.manifest +=
    "#EXT-X-PROGRAM-DATE-TIME:" +
    new Date(startMs).toISOString() +
    "\n#EXTINF:2.000,\n" +
    index +
    ".ts\n";
  publish(
    path + "index.m3u8",
    channel.manifest + (last ? "#EXT-X-ENDLIST\n" : ""),
  );
  const event = {
    index,
    id: slot.id,
    startMs,
    endMs: startMs + 2000,
    kind: slot.kind,
    track,
    source,
    issuedMs: Date.now(),
  };
  events.push(event);
  publish(path + "events.json", JSON.stringify(events));
  return event;
}
export async function runPlayout({
  dir,
  plan,
  maxSegments = 60,
  realtime = true,
  fromMs = plan.startMs,
  beforeSelect,
  onFault,
  select = ({ track }) => (track.endsWith("a") ? "A" : "B"),
  onEvents,
}) {
  if (!Number.isInteger(maxSegments) || maxSegments < 1 || maxSegments > 360)
    throw RangeError("segment bound");
  const snapshot = approve(structuredClone(plan.draft));
  if (!isDeepStrictEqual(plan, snapshot)) throw Error("approval mismatch");
  const { startMs: origin, endMs, slots } = snapshot;
  if (
    !Number.isSafeInteger(fromMs) ||
    fromMs < origin ||
    (fromMs - origin) % 2000 ||
    fromMs + 2000 * maxSegments > endMs
  )
    throw RangeError("outside schedule");
  if (!existsSync(dir + "/inputs/vod.ts")) await prepareSources(dir);
  const channels = tracks.map((track) => {
    mkdirSync(dir + "/" + track);
    return { track, manifest: header, events: [] };
  });
  publish(
    dir + "/plan.json",
    JSON.stringify({
      revision: snapshot.revision,
      draft: snapshot.draft,
      fromMs,
      maxSegments,
      realtime,
    }),
  );
  let cursor = 0;
  for (let index = 0; index < maxSegments; index++) {
    const startMs = fromMs + index * 2000;
    while (slots[cursor].endMs <= startMs) cursor++;
    const slot = Object.freeze(slots[cursor]);
    if (realtime) await wait(Math.max(0, startMs - Date.now()));
    await settle(
      ["A", "B"].map((name) =>
        generate(dir, name, index).catch(() =>
          rmSync(dir + "/inputs/" + name + ".ts", { force: true }),
        ),
      ),
    );
    await beforeSelect?.({ dir, index, slot });
    const latest = await settle(
      channels.map((channel) =>
        emit(
          {
            dir,
            index,
            slot,
            startMs,
            select,
            onFault,
            last: index === maxSegments - 1,
          },
          channel,
        ),
      ),
    );
    await onEvents?.(latest);
  }
  return channels.flatMap((c) => c.events);
}

async function settle(jobs) {
  const outcomes = await Promise.allSettled(jobs);
  const failed = outcomes.find((job) => job.status === "rejected");
  if (failed) throw failed.reason;
  return outcomes.map((job) => job.value);
}
