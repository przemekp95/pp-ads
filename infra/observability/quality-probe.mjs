import { createHash, randomUUID } from "node:crypto";
import { statSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Local, trusted two-second MPEG-TS fixtures only. Never return decoder logs.
function decode(input) {
  try {
    const { stdout, stderr, status } = spawnSync(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-nostats",
        "-xerror",
        "-filter_threads",
        "1",
        "-threads",
        "1",
        "-protocol_whitelist",
        "pipe",
        "-f",
        "mpegts",
        "-i",
        "pipe:0",
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-vf",
        "blackdetect=d=1.2,freezedetect=n=-55dB:d=1.2",
        "-af",
        "aresample=48000,ashowinfo,silencedetect=n=-45dB:d=1.2",
        "-fps_mode",
        "passthrough",
        "-progress",
        "pipe:1",
        "-f",
        "null",
        "-",
      ],
      {
        input,
        encoding: "utf8",
        killSignal: "SIGKILL",
        timeout: 5000,
        maxBuffer: 131072,
      },
    );
    if (status !== 0) return ["decode"];
    const faults = [];
    const frames = Number([...stdout.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1]);
    const samples = [...stderr.matchAll(/nb_samples:(\d+)/g)].reduce(
      (s, m) => s + Number(m[1]),
      0,
    );
    if (frames !== 48 || (samples > 0 && samples < 95000)) faults.push("short");
    if (!samples) faults.push("no-audio");
    else if (stderr.includes("silence_start:")) faults.push("silence");
    if (stderr.includes("black_start:")) faults.push("black");
    else if (stderr.includes("freeze_start:")) faults.push("freeze");
    return faults;
  } catch {
    return ["decode"];
  }
}

function sample(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
    throw Error("Invalid sample");
  return readFileSync(path);
}
export async function probe(path) {
  try {
    return decode(sample(path));
  } catch {
    return ["decode"];
  }
}
if (import.meta.main) {
  try {
    const [track, path] = process.argv.slice(2);
    if (!["r1a", "r2b"].includes(track) || process.argv.length !== 4)
      throw Error("Invalid configuration");
    const bytes = sample(path);
    const faults = decode(bytes);
    console.log(
      JSON.stringify({
        track,
        id: randomUUID(),
        at: new Date().toISOString(),
        digest: createHash("sha256").update(bytes).digest("hex"),
        faults,
      }),
    );
  } catch {
    console.error("Probe unavailable");
    process.exitCode = 1;
  }
}
