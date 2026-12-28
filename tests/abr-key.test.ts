import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readEncrypted,
  readKey,
  encryptAbr,
} from "../apps/api/media/abr-key.js";
test("VOD denies traversal, private keys and unencrypted sources", async () => {
  const d = "a".repeat(64);
  for (const name of [
    "key.json",
    "../manifest.mpd",
    "manifest.mpd/..",
    "master.m3u8",
    "seg-2-1.m4s\n",
  ])
    await assert.rejects(readEncrypted(d, name), /VOD_FILE/);
  await assert.rejects(readKey(`../${d}`), /VOD_DIGEST/);
  await assert.rejects(encryptAbr(`../${d}`, "."), /VOD_DIGEST/);
});
import { verifyEncrypted } from "../apps/api/media/abr-key.js";
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
test("VOD rejects changes to staged ciphertext before publication", async () => {
  const d = randomBytes(32).toString("hex"),
    dir = `.local/vod-encrypted/${d}`;
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(`${dir}/checksums.json`, "{}");
    await writeFile(`${dir}/seg-1-1.m4s`, "broken");
    await assert.rejects(verifyEncrypted(d), /VOD_INTEGRITY/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("an intact legacy dynamic MPD cannot be republished as VOD", async () => {
  const d = randomBytes(32).toString("hex");
  const dir = `.local/vod-encrypted/${d}`;
  await mkdir(dir, { recursive: true });
  try {
    const files = {
      "key.json": JSON.stringify({
        kid: "01".repeat(16),
        key: "02".repeat(16),
      }),
      "manifest.mpd": '<MPD type="dynamic"/>',
      "seg-0-1.m4s": "synthetic",
    };
    const { createHash } = await import("node:crypto");
    const hashes: Record<string, string> = {};
    for (const [name, bytes] of Object.entries(files)) {
      await writeFile(`${dir}/${name}`, bytes, { mode: 0o600 });
      hashes[name] = createHash("sha256").update(bytes).digest("hex");
    }
    await writeFile(`${dir}/checksums.json`, JSON.stringify(hashes));
    await assert.rejects(verifyEncrypted(d), /VOD_STATIC/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

import { VodEdge } from "../apps/api/media/vod-edge.js";
test("edge refuses a dynamic manifest from disk before caching it", async () => {
  const digest = randomBytes(32).toString("hex");
  const dir = `.local/vod-encrypted/${digest}`;
  await mkdir(dir, { recursive: true });
  try {
    const edge = new VodEdge(
      async () => ({
        digest,
        release: "test",
        rightsId: "pp/film/eme",
        from: 0,
        until: 5000,
        territory: "PL",
        device: "web",
        mode: "vod",
        avod: true,
        origin: "synthetic",
      }),
      readEncrypted,
      readKey,
      () => 1,
    );
    const { id, token } = await edge.start("film");
    const get = () => edge.get(id, token, "manifest.mpd");
    const path = `${dir}/manifest.mpd`;
    await writeFile(path, '<MPD type="dynamic"/>');
    await assert.rejects(get(), /VOD_STATIC/);
    const fixed = '<MPD type="static"/>';
    await writeFile(path, fixed);
    assert.equal((await get()).toString(), fixed);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("an old clear lead cannot be served even with a senc string in the payload", async () => {
  const digest = randomBytes(32).toString("hex");
  const dir = `.local/vod-encrypted/${digest}`;
  await mkdir(dir, { recursive: true });
  try {
    const file = "seg-0-1.m4s";
    await writeFile(
      `${dir}/${file}`,
      Buffer.from("000000086d6f6f660000000c6d64617473656e63", "hex"),
    );
    await assert.rejects(readEncrypted(digest, file), /VOD_CLEAR/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
