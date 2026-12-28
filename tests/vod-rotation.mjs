import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { VodEdge } from "../apps/api/media/vod-edge.ts";

let active = true;
const ids = [];
const events = [];
const reads = new Map();
let keyReads = 0;
export async function makeRotation(
  dir,
  { encryptAbr, readEncrypted, readKey },
) {
  const periods = [];
  let firstKey;
  const digests = [];
  let header;
  for (const i of [0, 1]) {
    const folder = join(dir, String(i));
    await mkdir(folder);
    execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x180:r=24:d=8",
        "-ss",
        String(i * 4),
        "-t",
        "4",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-threads",
        "1",
        "-g",
        "48",
        "-seg_duration",
        "2",
        "-f",
        "dash",
        "manifest.mpd",
      ],
      { cwd: folder },
    );
    const digest = createHash("sha256")
      .update(await readFile(join(folder, "chunk-stream0-00001.m4s")))
      .digest("hex");
    digests.push(digest);
    await encryptAbr(digest, folder);
    const key = await readKey(digest);
    if (i === 0) firstKey = key.key;
    else assert.ok(firstKey !== key.key, "expected a fresh period key");
    ids.push(Buffer.from(key.kid, "hex").toString("base64url"));
    const text = (await readEncrypted(digest, "manifest.mpd")).toString();
    // Only the two local pinned Shaka outputs are composed here.
    header = text
      .slice(0, text.indexOf("<Period "))
      .replace(
        /mediaPresentationDuration="[^"]+"/,
        'mediaPresentationDuration="PT8S"',
      );
    const content = text
      .match(/<Period [^>]+>([\s\S]*?)<\/Period>/)[1]
      .replaceAll("init-0.mp4", `init-${i}.mp4`)
      .replaceAll("seg-0-", `seg-${i}-`);
    periods.push(
      `<Period id="${i}" start="PT${4 * i}S" duration="PT4S">${content}</Period>`,
    );
  }
  assert.ok(ids[0] !== ids[1]);
  const manifest = Buffer.from(`${header + periods.join("")}</MPD>`);
  const digest = createHash("sha256").update(manifest).digest("hex");
  const grant = {
    digest,
    release: "two-period",
    rightsId: "pp/synthetic/eme",
    from: 0,
    until: Date.now() + 120000,
    device: "web",
    territory: "PL",
    mode: "vod",
    origin: "synthetic",
    avod: true,
  };
  return new VodEdge(
    async (title) => (active && title === "synthetic" ? grant : undefined),
    async (ref, file) => {
      assert.equal(ref, digest);
      reads.set(file, (reads.get(file) ?? 0) + 1);
      if (file === "manifest.mpd") return manifest;
      const match = /^(init|seg)-([01])([.-].*)$/.exec(file);
      assert.ok(match);
      return readEncrypted(
        digests[Number(match[2])],
        `${match[1]}-0${match[3]}`,
      );
    },
    async (ref, kid) => {
      keyReads++;
      const i = ids.indexOf(kid);
      assert.ok(ref === digest && i >= 0);
      return readKey(digests[i]);
    },
  );
}
export async function license(page, edge, id, token, kids, route, revoke) {
  const index = ids.indexOf(kids[0]);
  assert.ok(index >= 0);
  if (index === 1) {
    await page.waitForFunction(() => window.lastTime > 2);
    if (revoke) {
      const before = keyReads;
      active = false;
      for (const read of [
        () => edge.renew(id, token),
        () => edge.start("synthetic"),
        () => edge.get(id, token, "manifest.mpd"),
        () => edge.get(id, token, "seg-0-1.m4s"),
        () => edge.license(id, token, [ids[0]]),
        () => edge.license(id, token, kids),
      ])
        await assert.rejects(read(), { name: "ForbiddenException" });
      assert.equal(before, keyReads);
      events.push("denied");
      return route.fulfill({ status: 403 });
    }
    await edge.renew(id, token);
  }
  const issued = await edge.license(id, token, kids);
  events.push(index);
  return route.fulfill({ json: issued });
}
export async function verify(open) {
  for (const revoke of [false, true]) {
    events.length = 0;
    const { page, stats } = await open(false, revoke);
    await page.locator("video").evaluate((v) => {
      v.muted = true;
      v.play().catch(() => {});
    });
    if (revoke) {
      await page.getByRole("alert").waitFor();
      await page.waitForLoadState("networkidle");
      assert.equal(stats.closed, 1);
    } else await page.waitForFunction(() => window.lastTime > 5);
    const last = await page.evaluate(() => window.lastTime);
    assert.ok(revoke ? last < 4 && last > 2 : last > 5);
    assert.equal(stats.licenses, 2);
    assert.equal(reads.get("manifest.mpd"), 1);
    assert.equal(reads.get("seg-0-1.m4s"), 1);
    assert.equal(keyReads, revoke ? 3 : 2);
    assert.deepEqual(events, [0, revoke ? "denied" : 1]);
    console.log(
      page.context().browser().version(),
      "periods",
      events,
      "last frame (s)",
      last,
      "manifest and first fragment storage reads",
      reads.get("manifest.mpd"),
      reads.get("seg-0-1.m4s"),
    );
    if (!revoke) {
      const closed = page.waitForResponse((r) => r.url().endsWith("/close"));
      await page.getByRole("button", { name: "Wróć do katalogu" }).click();
      assert.equal((await closed).status(), 200);
      assert.equal(stats.closed, 1);
    }
    await page.close();
  }
}
