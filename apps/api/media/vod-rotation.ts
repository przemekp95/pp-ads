import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { ForbiddenException } from "@nestjs/common";
import { encode } from "./abr-encode.js";
import {
  encryptAbr,
  verifyEncrypted,
  checkedEncrypted,
  checkedKey,
} from "./abr-key.js";

const periods = [0, 1] as const;
function ref(digest: string, index: number) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("ROTATION_DIGEST");
  return createHash("sha256")
    .update(`pp:eme-rotate:1:${digest}:${index}`)
    .digest("hex");
}
export async function prepareRotation(digest: string, source: Buffer) {
  if (createHash("sha256").update(source).digest("hex") !== digest)
    throw Error("ROTATION_DIGEST");
  for (const i of periods) {
    const dir = await mkdtemp(join(".local/abr", ".period-"));
    try {
      await encode(dir, source, i);
      await encryptAbr(ref(digest, i), dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  await rotation.verify(digest);
}

// Only the pinned static Packager output. Distinct track namespaces for each period.
async function describe(digest: string) {
  let header = "";
  const parts: string[] = [];
  const kids: string[] = [];
  for (const i of periods) {
    const id = ref(digest, i);

    const text = (await checkedEncrypted(id, "manifest.mpd")).toString();
    const match =
      /^([\s\S]*?)<Period [^>]+>([\s\S]*?)<\/Period>\s*<\/MPD>\s*$/.exec(text);
    if (!match || match[2].includes("<Period"))
      throw Error("ROTATION_MANIFEST");
    const ids = new Set(
      Array.from(match[2].matchAll(/cenc:default_KID="([^"]+)"/g), (m) =>
        m[1].replaceAll("-", ""),
      ),
    );
    const [kid] = ids;
    if (ids.size !== 1 || !/^[a-f0-9]{32}$/.test(kid))
      throw Error("ROTATION_MANIFEST");
    kids.push(kid);
    header = match[1].replace(
      /mediaPresentationDuration="[^"]+"/,
      'mediaPresentationDuration="PT8S"',
    );
    const content = match[2].replace(
      /(init|seg)-([0-6])([.-])/g,
      (_, name, track, sep) => `${name}-${10 * i + Number(track)}${sep}`,
    );
    parts.push(
      `<Period id="${i}" start="PT${4 * i}S" duration="PT4S">${content}</Period>`,
    );
  }
  if (kids[0] === kids[1]) throw Error("ROTATION_KEYS");
  return { kids, manifest: Buffer.from(`${header}${parts.join("")}</MPD>`) };
}
export const rotation = {
  async verify(digest: string) {
    for (const i of periods) await verifyEncrypted(ref(digest, i));
    const { kids } = await describe(digest);
    const keys = await Promise.all(
      periods.map((i) => checkedKey(ref(digest, i))),
    );
    if (keys.some((k, i) => k.kid !== kids[i]) || keys[0].key === keys[1].key)
      throw Error("ROTATION_KEYS");
  },
  async read(digest: string, file: string) {
    if (file === "manifest.mpd") return (await describe(digest)).manifest;
    const m = /^(init|seg)-(1?)([0-6])(\.mp4|-\d+\.m4s)$/.exec(file);
    if (!m) throw new ForbiddenException();
    return checkedEncrypted(
      ref(digest, m[2] ? 1 : 0),
      `${m[1]}-${m[3]}${m[4]}`,
    );
  },
  async key(digest: string, kid: string) {
    const { kids } = await describe(digest);
    const i = kids.findIndex(
      (k) => Buffer.from(k, "hex").toString("base64url") === kid,
    );
    if (i < 0) throw new ForbiddenException();
    const key = await checkedKey(ref(digest, i));
    if (key.kid !== kids[i]) throw new ForbiddenException();
    return key;
  },
};
