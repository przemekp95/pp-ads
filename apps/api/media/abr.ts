import { prepareRotation, rotation } from "./vod-rotation.js";
export { ladder, boundaries, checkTiming } from "./abr-profile.js";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { encode } from "./abr-encode.js";
import { readKey, encryptAbr, verifyEncrypted } from "./abr-key.js";
type Report = Awaited<ReturnType<typeof encode>> & {
  jobId: string;
  digest: string;
  elapsedMs: number;
  files: Record<string, string>;
};
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
export function abrDirectory(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("ABR_DIGEST");
  return resolve(".local/abr", digest);
}
export async function abrReport(digest: string): Promise<Report> {
  const report = JSON.parse(
    await readFile(join(abrDirectory(digest), "report.json"), "utf8"),
  );
  if (
    report.digest !== digest ||
    !report.files?.["master.m3u8"] ||
    !report.files["manifest.mpd"]
  )
    throw Error("ABR_REPORT");
  return report;
}
async function verified(report: Report, file: string) {
  if (
    !Object.hasOwn(report.files, file) ||
    !/^[a-z0-9_-]+\.(m3u8|mpd|m4s)$/.test(file)
  )
    throw Error("ABR_FILE");
  const bytes = await readFile(join(abrDirectory(report.digest), file));
  if (hash(bytes) !== report.files[file]) throw Error("ABR_CORRUPT");
  return bytes;
}
export async function readAbr(digest: string, file: string) {
  return verified(await abrReport(digest), file);
}
export async function validatePublication(
  digest: string,
  encrypted = Boolean(process.env.SHAKA_PACKAGER),
  rotate = false,
) {
  const report = await abrReport(digest);
  for (const file of Object.keys(report.files)) await verified(report, file);
  if (encrypted || rotate) await verifyEncrypted(digest);
  if (rotate) {
    if (report.durationMs !== 8000) throw Error("ROTATION_DURATION");
    await rotation.verify(digest);
  }
  return report;
}

async function generate(digest: string, source: Buffer) {
  const dir = abrDirectory(digest);
  const root = resolve(".local/abr");
  await mkdir(root, { mode: 0o700, recursive: true });
  try {
    const report = await validatePublication(digest, false);
    if (process.env.SHAKA_PACKAGER) {
      await readKey(digest).catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return encryptAbr(digest, dir);
      });
      await verifyEncrypted(digest);
    }
    return report;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const tmp = await mkdtemp(join(root, ".stage-"));
  try {
    const start = performance.now();
    const result = await encode(tmp, source);
    const files: Record<string, string> = {};
    for (const file of await readdir(tmp))
      files[file] = hash(await readFile(join(tmp, file)));
    if (process.env.SHAKA_PACKAGER) await encryptAbr(digest, tmp);
    const report = {
      ...result,
      jobId: randomUUID(),
      digest,
      elapsedMs: Math.round(performance.now() - start),
      files,
    };
    await writeFile(join(tmp, "report.json"), JSON.stringify(report));
    await rename(tmp, dir);
    return report;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const pending = new Map<string, Promise<Report>>();
let tail = Promise.resolve();
export async function enqueueAbr(
  digest: string,
  source: Buffer,
  rotate = false,
) {
  if (hash(source) !== digest) throw Error("ABR_DIGEST");
  const jobKey = rotate ? `rotate:${digest}` : digest;
  const existing = pending.get(jobKey);
  if (existing) return existing;
  if (pending.size >= 4) throw Error("ABR_BUSY");
  const job = tail
    .then(async () => {
      const report = await generate(digest, source);
      if (rotate) await prepareRotation(digest, source);
      return report;
    })
    .finally(() => pending.delete(jobKey));
  pending.set(jobKey, job);
  tail = job.then(
    () => {},
    () => {},
  );
  return job;
}
