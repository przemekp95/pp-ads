import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
// Local, trusted two-second MPEG-TS fixtures only. Never return decoder logs.
export async function probe(path) {
  try {
    const { stdout, stderr } = await run(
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
        "file",
        "-f",
        "mpegts",
        "-i",
        path,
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
      { timeout: 5000, maxBuffer: 131072 },
    );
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
