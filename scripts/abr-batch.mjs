import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { probe } from "../apps/api/media/probe.ts";
process.umask(0o077);
await mkdir(".local", { recursive: true });
const run = await mkdtemp(resolve(".local/abr-run-"));
console.log(run);
process.chdir(run);
const { enqueueAbr, validatePublication } =
  await import("../apps/api/media/abr.ts");
const reports = [];
for (let i = 0; i < 20; i++) {
  const h = [1080, 720, 540, 360][i % 4];
  const duration = i === 0 ? 8.5 : 2.5 + Math.floor(i / 4) * 0.5;
  const name = `sample-${i}.webm`;
  execFileSync("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    `testsrc2=s=${(h * 16) / 9}x${h}:r=24:d=${duration}`,
    "-c:v",
    "libvpx-vp9",
    "-threads",
    "3",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-fflags",
    "+bitexact",
    name,
  ]);
  const source = await readFile(name);
  const digest = createHash("sha256").update(source).digest("hex");
  try {
    if (!(await probe(source)).ok) throw Error("PROBE");
    const { files, ...report } = await enqueueAbr(digest, source);
    await validatePublication(digest);
    if (report.heights.at(-1) !== h) throw Error("HEIGHT");
    reports.push({
      ...report,
      name,
      objectCount: Object.keys(files).length,
      secondsPerMinute: (60 * report.elapsedMs) / report.durationMs,
      defects: [],
    });
  } catch (err) {
    reports.push({
      name,
      digest,
      defects: [err.message.split("\n")[0].slice(0, 40)],
    });
    process.exitCode = 1;
  }
  await writeFile("results.json", JSON.stringify(reports, null, 2));
  console.log(name, reports.at(-1).defects);
}
