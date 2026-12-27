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
