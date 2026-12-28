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
import { createHash, randomBytes } from "node:crypto";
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
test("cold cache sanitizes missing, dynamic and damaged manifests and retries after repair", async () => {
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
    const unavailable = {
      name: "ServiceUnavailableException",
      message: "VOD_UNAVAILABLE",
      status: 503,
    };
    await assert.rejects(get(), unavailable);
    await writeFile(path, '<MPD type="dynamic"/>');
    await assert.rejects(readEncrypted(digest, "manifest.mpd"), /VOD_STATIC/);
    await assert.rejects(get(), unavailable);
    const fixed = '<MPD type="static"/>';
    await writeFile(
      `${dir}/checksums.json`,
      JSON.stringify({
        "manifest.mpd": createHash("sha256").update(fixed).digest("hex"),
      }),
    );
    await writeFile(path, '<MPD type="static"><Period/></MPD>');
    await assert.rejects(
      readEncrypted(digest, "manifest.mpd"),
      /VOD_INTEGRITY/,
    );
    await assert.rejects(get(), unavailable);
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

test("single-period VOD refuses substituted initialization and key bytes and recovers after repair", async (t) => {
  const digest = randomBytes(32).toString("hex");
  const dir = `.local/vod-encrypted/${digest}`;
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = "init-0.mp4";
  const original = "synthetic init";
  const key = { kid: "01".repeat(16), key: "02".repeat(16) };
  const checksum = (data: string) =>
    createHash("sha256").update(data).digest("hex");
  await writeFile(
    `${dir}/checksums.json`,
    JSON.stringify({
      [file]: checksum(original),
      "key.json": checksum(JSON.stringify(key)),
    }),
  );
  await writeFile(`${dir}/${file}`, "replaced");
  await writeFile(
    `${dir}/key.json`,
    JSON.stringify({ ...key, key: "03".repeat(16) }),
    { mode: 0o600 },
  );
  await assert.rejects(readEncrypted(digest, file), /VOD_INTEGRITY/);
  await assert.rejects(readKey(digest), /VOD_INTEGRITY/);
  await writeFile(`${dir}/${file}`, original);
  await writeFile(`${dir}/key.json`, JSON.stringify(key));
  assert.equal((await readEncrypted(digest, file)).toString(), original);
  assert.ok((await readKey(digest)).key === key.key);
});
