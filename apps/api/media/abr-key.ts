import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
  appendFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(".local/vod-encrypted");
function directory(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("VOD_DIGEST");
  return join(root, digest);
}
// Pinned Shaka profile: one fragment, track and sample run per segment.
// Look only at box headers. Encoded media may contain arbitrary text.
function singleBox(bytes: Buffer, type: string) {
  let found: Buffer | undefined;
  for (let offset = 0; offset < bytes.length;) {
    if (bytes.length - offset < 8) throw Error("VOD_CLEAR");
    const size = bytes.readUInt32BE(offset);
    if (size < 8 || size > bytes.length - offset) throw Error("VOD_CLEAR");
    if (bytes.toString("latin1", offset + 4, offset + 8) === type) {
      if (found) throw Error("VOD_CLEAR");
      found = bytes.subarray(offset + 8, offset + size);
    }
    offset += size;
  }
  if (!found) throw Error("VOD_CLEAR");
  return found;
}
function requireEncryptionInfo(bytes: Buffer) {
  const track = singleBox(singleBox(bytes, "moof"), "traf");
  const run = singleBox(track, "trun");
  const encryption = singleBox(track, "senc");
  if (run.length < 8 || encryption.length < 8) throw Error("VOD_CLEAR");
  const samples = run.readUInt32BE(4);
  if (
    !samples ||
    encryption.readUInt32BE(4) !== samples ||
    encryption.length < 8 + samples * 8
  )
    throw Error("VOD_CLEAR");
}
export async function readEncrypted(digest: string, file: string) {
  if (!/^(manifest\.mpd|init-\d+\.mp4|seg-\d+-\d+\.m4s)$/.test(file))
    throw Error("VOD_FILE");
  const bytes = await readFile(join(directory(digest), file));
  if (file === "manifest.mpd") requireStatic(bytes.toString("utf8"));
  if (file.startsWith("seg-")) requireEncryptionInfo(bytes);
  return bytes;
}
async function verifyFile(digest: string, file: string, bytes: Buffer) {
  const hashes = JSON.parse(
    await readFile(join(directory(digest), "checksums.json"), "utf8"),
  );
  if (hashes[file] !== createHash("sha256").update(bytes).digest("hex"))
    throw Error("VOD_INTEGRITY");
}
export async function checkedEncrypted(digest: string, file: string) {
  const bytes = await readEncrypted(digest, file);
  await verifyFile(digest, file, bytes);
  return bytes;
}
export async function readKey(digest: string) {
  return parseKey(await readFile(join(directory(digest), "key.json")));
}
export async function checkedKey(digest: string) {
  const bytes = await readFile(join(directory(digest), "key.json"));
  await verifyFile(digest, "key.json", bytes);
  return parseKey(bytes);
}
function parseKey(bytes: Buffer): { kid: string; key: string } {
  const { kid, key } = JSON.parse(bytes.toString("utf8"));
  if (
    ![key, kid].every((x) => typeof x === "string" && /^[a-f0-9]{32}$/.test(x))
  )
    throw Error("VOD_KEY");
  return { kid, key };
}

async function tracks(source: string, tmp: string) {
  const files = await readdir(source);
  const init = files.filter((f) => /^init-stream\d+\.m4s$/.test(f)).sort();
  if (init.length < 1 || init.length > 7) throw Error("VOD_TRACKS");
  const inputs: string[] = [];
  for (const name of init) {
    const i = name.slice(11, -4);
    const parts = files
      .filter(
        (f) =>
          f.startsWith(`chunk-stream${i}-`) &&
          /^chunk-stream\d+-\d{5}\.m4s$/.test(f),
      )
      .sort();
    if (!parts.length) throw Error("VOD_PARTS");
    for (const part of [name, ...parts])
      await appendFile(
        join(tmp, `${i}.mp4`),
        await readFile(join(source, part)),
      );
    const audio = init.length >= 4 ? Number(i) - (init.length - 3) : -1;
    const role =
      [
        ",language=pol,dash_roles=main",
        ",language=eng,dash_roles=alternate",
        ",language=pol,dash_roles=description,dash_accessibilities=urn:mpeg:dash:role:2011=description",
      ][audio] ?? "";
    inputs.push(
      `in=${i}.mp4,stream=0,init_segment=init-${i}.mp4,segment_template=seg-${i}-$Number$.m4s${role}`,
    );
  }
  return inputs;
}

function requireStatic(mpd: string) {
  if (!/<MPD\b[^>]*\stype="static"/.test(mpd)) throw Error("VOD_STATIC");
}

export async function encryptAbr(digest: string, source: string) {
  const dest = directory(digest);
  const binary = process.env.SHAKA_PACKAGER;
  if (!binary) throw Error("VOD_PACKAGER");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(root, ".stage-"));
  try {
    const kid = randomBytes(16).toString("hex"),
      key = randomBytes(16).toString("hex");
    const inputs = await tracks(source, tmp);
    await writeFile(
      join(tmp, "flags"),
      `--keys=label=:key_id=${kid}:key=${key}\n`,
      { mode: 0o600 },
    );
    await promisify(execFile)(
      resolve(binary),
      [
        ...inputs,
        "--flagfile=flags",
        "--enable_raw_key_encryption",
        "--clear_lead=0",
        "--protection_systems=CommonSystem",
        "--segment_duration=2",
        "--generate_static_live_mpd",
        "--mpd_output=manifest.mpd",
      ],
      { cwd: tmp, timeout: 120000, env: { LANG: "C" } },
    ).catch(() => {
      throw Error("VOD_PACKAGING");
    });
    const mpd = await readFile(join(tmp, "manifest.mpd"), "utf8");
    requireStatic(mpd);
    if (!mpd.includes("cenc:default_KID") || !mpd.includes("cenc:pssh"))
      throw Error("VOD_CENC");
    for (const f of await readdir(tmp)) {
      if (f === "flags" || /^\d+\.mp4$/.test(f)) await rm(join(tmp, f));
      else if (
        f.startsWith("init-") &&
        !(await readFile(join(tmp, f))).includes(Buffer.from("tenc"))
      )
        throw Error("VOD_CLEAR");
    }
    await writeFile(join(tmp, "key.json"), JSON.stringify({ kid, key }), {
      mode: 0o600,
    });
    await writeFile(join(tmp, "checksums.json"), await checksums(tmp), {
      mode: 0o600,
    });
    await rename(tmp, dest).catch(async (err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOTEMPTY" && err.code !== "EEXIST") throw err;
      await verifyEncrypted(digest);
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
async function checksums(dir: string, expected?: string) {
  let invalidSegment = false;
  const hashes: Record<string, string> = {};
  for (const name of (await readdir(dir)).sort()) {
    if (name === "checksums.json") continue;
    const bytes = await readFile(join(dir, name));
    hashes[name] = createHash("sha256").update(bytes).digest("hex");
    if (name.startsWith("seg-")) {
      try {
        requireEncryptionInfo(bytes);
      } catch {
        invalidSegment = true;
      }
    }
  }
  if (!hashes["manifest.mpd"] || !hashes["key.json"] || !hashes["seg-0-1.m4s"])
    throw Error("VOD_INTEGRITY");
  const actual = JSON.stringify(hashes);
  if (expected !== undefined && actual !== expected)
    throw Error("VOD_INTEGRITY");
  requireStatic(await readFile(join(dir, "manifest.mpd"), "utf8"));
  if (invalidSegment) throw Error("VOD_CLEAR");
  return actual;
}
export async function verifyEncrypted(digest: string) {
  const dir = directory(digest);
  await checksums(dir, await readFile(join(dir, "checksums.json"), "utf8"));
  await readKey(digest);
}
