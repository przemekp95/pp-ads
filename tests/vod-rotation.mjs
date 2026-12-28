import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { VodEdge } from "../apps/api/media/vod-edge.ts";

let active = true;
let secondKeyPath;
const ids = [];
const events = [];
const reads = new Map();
let keyReads = 0;
export async function makeRotation(dir, { readEncrypted, readKey }) {
  const { enqueueAbr, validatePublication } =
    await import("../apps/api/media/abr.ts");
  const { rotation } = await import("../apps/api/media/vod-rotation.ts");
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=640x360:r=24:d=8",
      "-c:v",
      "libvpx-vp9",
      "-threads",
      "2",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-fflags",
      "+bitexact",
      "in.webm",
    ],
    { cwd: dir },
  );
  const source = await readFile(join(dir, "in.webm"));
  const digest = createHash("sha256").update(source).digest("hex");
  await enqueueAbr(digest, source);
  await assert.rejects(validatePublication(digest, true, true), {
    code: "ENOENT",
  });
  await enqueueAbr(digest, source, true);
  await validatePublication(digest, true, true);
  const manifest = (await rotation.read(digest, "manifest.mpd")).toString();
  for (const [, kid] of manifest.matchAll(/cenc:default_KID="([^"]+)"/g)) {
    const id = Buffer.from(kid.replaceAll("-", ""), "hex").toString(
      "base64url",
    );
    if (!ids.includes(id)) ids.push(id);
  }
  assert.equal(ids.length, 2);
  const single = await readKey(digest);
  await assert.rejects(
    rotation.key(digest, Buffer.from(single.kid, "hex").toString("base64url")),
    { name: "ForbiddenException" },
  );
  // Corruption of the second package must not yield bytes or a renewed session.
  const second = createHash("sha256")
    .update(`pp:eme-rotate:1:${digest}:1`)
    .digest("hex");
  secondKeyPath = join(dir, ".local/vod-encrypted", second, "key.json");
  const path = join(dir, ".local/vod-encrypted", second, "init-0.mp4");
  const original = await readFile(path);
  try {
    await writeFile(path, Buffer.from("invalid init"));
    await assert.rejects(rotation.read(digest, "init-10.mp4"), /VOD_INTEGRITY/);
    await assert.rejects(
      validatePublication(digest, true, true),
      /VOD_INTEGRITY/,
    );
  } finally {
    await writeFile(path, original);
  }
  const grant = {
    digest,
    release: "two-period",
    rightsId: "pp/synthetic/eme-rotate",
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
    readEncrypted,
    readKey,
    Date.now,
    {
      verify: rotation.verify,
      async read(ref, file) {
        assert.equal(ref, digest);
        reads.set(file, (reads.get(file) ?? 0) + 1);
        return rotation.read(ref, file);
      },
      async key(ref, kid) {
        keyReads++;
        assert.equal(ref, digest);
        return rotation.key(ref, kid);
      },
    },
  );
}
export async function license(page, edge, id, token, kids, route, scenario) {
  const index = ids.indexOf(kids[0]);
  assert.ok(index >= 0);
  if (index === 1) {
    await page.waitForFunction(() => window.lastTime > 2);
    if (scenario === "outage") {
      await edge.renew(id, token);
      const unavailable = `${secondKeyPath}.offline`;
      await rename(secondKeyPath, unavailable);
      try {
        const failure = await edge
          .license(id, token, kids)
          .catch((error) => error);
        assert.equal(failure.getStatus(), 503);
        assert.equal(failure.message, "VOD_UNAVAILABLE");
        await assert.rejects(edge.renew(id, token), {
          name: "ServiceUnavailableException",
        });
        events.push("unavailable");
        return await route.fulfill({ status: failure.getStatus() });
      } finally {
        await rename(unavailable, secondKeyPath);
      }
    }
    if (scenario === "withdrawn") {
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
  for (const scenario of ["outage", "recovered", "withdrawn"]) {
    const before = keyReads;
    events.length = 0;
    const { page, stats } = await open(false, scenario);
    await page.locator("video").evaluate((v) => {
      v.muted = true;
      v.play().catch(() => {});
    });
    const blocked = scenario !== "recovered";
    if (blocked) {
      await page.getByRole("alert").waitFor();
      await page.waitForLoadState("networkidle");
      assert.equal(stats.closed, 1);
    } else await page.waitForFunction(() => window.lastTime > 5);
    const last = await page.evaluate(() => window.lastTime);
    assert.ok(blocked ? last < 4 && last > 2 : last > 5);
    assert.equal(stats.licenses, 2);
    assert.equal(reads.get("manifest.mpd"), 1);
    assert.equal(reads.get("seg-0-1.m4s"), 1);
    assert.equal(keyReads - before, scenario === "withdrawn" ? 1 : 2);
    assert.deepEqual(events, [
      0,
      scenario === "outage" ? "unavailable" : blocked ? "denied" : 1,
    ]);
    console.log(
      page.context().browser().version(),
      "periods",
      events,
      "last frame (s)",
      last,
      "manifest and first fragment edge cache misses",
      reads.get("manifest.mpd"),
      reads.get("seg-0-1.m4s"),
    );
    if (!blocked) {
      const closed = page.waitForResponse((r) => r.url().endsWith("/close"));
      await page.getByRole("button", { name: "Wróć do katalogu" }).click();
      assert.equal((await closed).status(), 200);
      assert.equal(stats.closed, 1);
    }
    await page.close();
  }
}
