import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { createArchive, restoreArchive } from "./archive.mjs";

const day = 86400000;
const origin = Date.UTC(2026, 0, 1);
const record = (startMs, patch = {}) => ({
  kind: "program",
  programId: "film",
  startMs,
  untilMs: origin + 10 * day,
  rights: ["dvr", "catchup"],
  caption: "Napisy",
  bytes: Buffer.from("clean"),
  ...patch,
});
for (const region of ["r1", "r2"])
  test(
    region +
      " DVR boundary, permissions, forbidden ranges and already issued URLs",
    () => {
      let now = origin + day;
      const archive = createArchive(region, () => now);
      const startMs = now - 7200000;
      for (let i = -1; i < 4; i++) archive.record(record(startMs + i * 2000));
      assert.equal(archive.open("dvr", startMs - 2000), null);
      assert.equal(archive.open("live", startMs), null);
      assert.equal(archive.open("dvr", startMs + 1), null);
      assert.equal(archive.open("dvr", startMs).segmentStartMs.length, 3);
      const window = archive.open("dvr", startMs);
      now++;
      assert.equal(archive.read(window.playlist), null);
      assert.equal(archive.read(window.captions), null);
      assert.equal(
        archive.read(window.playlist.replace("index.m3u8", "0.ts")),
        null,
      );
      const issued = archive.open("catchup", startMs);
      const media = issued.playlist.replace("index.m3u8", "1.ts");
      assert.equal(archive.read(media).toString(), "clean");
      archive.revoke(startMs + 2001, startMs + 2002);
      assert.equal(archive.read(media), null);
      assert.equal(archive.read(issued.captions), null);
      assert.equal(archive.open("catchup", startMs + 2000), null);
      const edited = archive.open("catchup", startMs);
      assert.deepEqual(edited.segmentStartMs, [startMs, startMs + 4000]);
      assert.doesNotMatch(
        archive.read(edited.playlist),
        new RegExp(new Date(startMs + 2000).toISOString()),
      );
      assert.match(
        archive.read(edited.captions),
        /00:00:02.000 --> 00:00:04.000/,
      );
      assert.equal(
        archive.read(edited.playlist.replace("index.m3u8", "2.ts")),
        null,
      );
    },
  );
test("day seven keeps six-day film, forgets oldest segments and redecides without storing ads", () => {
  let now = origin + day + 6000;
  const archive = createArchive("r1", () => now);
  assert.throws(() => archive.record(record(origin, { kind: "ad" })));
  assert.throws(() =>
    archive.record(record(origin, { decisionId: "private" })),
  );
  for (const t of [
    origin,
    origin + day,
    origin + day + 2000,
    origin + day + 4000,
  ])
    archive.record(record(t));
  now = origin + 7 * day;
  archive.purge();
  assert.equal(archive.open("catchup", origin), null);
  assert.equal(archive.index().length, 3);
  assert.equal(archive.deletions.length, 1);
  const a = archive.open("catchup", origin + day),
    b = archive.open("catchup", origin + day);
  assert.notEqual(a.decisionId, b.decisionId);
  assert.equal(a.fill, false);
  now = origin + 8 * day + 6000;
  archive.purge();
  assert.deepEqual(archive.index(), []);
  assert.equal(archive.deletions.length, 4);
  assert.equal(archive.read(a.playlist), null);
});
test("local route cannot cross regional session or rights boundaries", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { createArchiveDemo } = await import("./archive-demo.mjs");
  const dir = mkdtempSync(tmpdir() + "/archive-");
  t.after(() => rmSync(dir, { recursive: true }));
  for (let i = 0; i < 12; i++) writeFileSync(dir + "/" + i + ".ts", String(i));
  const route = await createArchiveDemo(dir);
  async function get(url) {
    const r = {};
    await route(
      { method: "GET", url },
      {
        writeHead(status, headers) {
          r.status = status;
          assert.equal(headers["Cache-Control"], "no-store");
        },
        end(body) {
          r.body = body;
        },
      },
    );
    return r;
  }
  for (const region of ["r1", "r2"]) {
    const prefix = "/archive/" + region + "/";
    for (const mode of ["outside", "blocked", "expired"])
      assert.equal((await get(prefix + mode)).status, 403);
    for (const [i, mode] of ["live", "start", "rewind", "catchup"].entries()) {
      const session = JSON.parse((await get(prefix + mode)).body);
      assert.equal(session.anchorMs, session.nowMs);
      assert.equal(session.clock, "simulated");
      assert.ok(session.wallMs >= session.nowMs);
      assert.equal(
        session.nowMs - session.startMs,
        [6000, 3600000, 5400000, 6 * day][i],
      );
      assert.equal(session.fill, false);
      const urls = (await get(session.playlist)).body
        .split("\n")
        .filter((l) => l.endsWith(".ts"));
      assert.equal(urls.length, 3);
      assert.equal((await get(urls[0])).body.toString(), String(3 * i));
      assert.equal(
        (await get(urls[0].replace(region, region === "r1" ? "r2" : "r1")))
          .status,
        403,
      );
    }
  }
});

test("revoked and expired records cannot be replayed via stale or recycled paths", () => {
  let now = origin + 6000;
  const a = createArchive("r2", () => now);
  const old = record(origin, { untilMs: now + 1000 });
  a.record(old);
  a.record(record(origin + 2000));
  const s = a.open("dvr", origin);
  now += 1000;
  assert.equal(a.read(s.playlist.replace("index.m3u8", "0.ts")), null);
  assert.equal(a.read(s.captions), null);
  assert.equal(a.read(s.playlist), null);
  assert.equal(a.open("dvr", origin), null);
  assert.throws(() => a.record(record(origin)));
  a.revoke(origin + 2000, origin + 4000);
  assert.throws(() => a.record(record(origin + 2000)));
});

test("session expiry requires fresh rights check and a fresh decision", () => {
  let now = origin + 2000;
  const a = createArchive("r1", () => now);
  a.record(record(origin));
  const first = a.open("dvr", origin);
  now += 60000;
  assert.equal(a.read(first.playlist), null);
  assert.notEqual(a.open("dvr", origin).decisionId, first.decisionId);
});

test("revoked UTC ranges reject late arrivals, including partial overlap", () => {
  const a = createArchive("r1", () => origin + 20000);
  a.revoke(origin + 4500, origin + 6600);
  a.revoke(origin + 2000, origin + 4500);
  a.record(record(origin));
  for (const offset of [2000, 4000, 6000])
    assert.throws(() => a.record(record(origin + offset)));
  a.record(record(origin + 8000));
  assert.deepEqual(
    a.index().map((r) => r.startMs),
    [origin, origin + 8000],
  );
});
test("local inventory is evaluated anew for the requested region and programme", async () => {
  const { inventoryDecision } = await import("./archive.mjs");
  const campaign = {
    region: "r1",
    programId: "film",
    fromMs: origin,
    untilMs: origin + 10000,
  };
  const context = { region: "r1", programId: "film", nowMs: origin + 2000 };
  for (const patch of [
    { region: "r2" },
    { programId: "news" },
    { nowMs: origin - 1 },
    { nowMs: campaign.untilMs },
  ])
    assert.equal(
      inventoryDecision({ ...context, ...patch }, [campaign]).fill,
      false,
    );
  assert.equal(inventoryDecision(context, [campaign]).fill, true);
  let stock = [];
  const a = createArchive(
    "r1",
    () => context.nowMs,
    (c) => inventoryDecision(c, stock),
  );
  a.record(record(origin));
  assert.equal(a.open("catchup", origin).fill, false);
  stock = [campaign];
  assert.throws(() => a.open("catchup", origin), /no fill/);
});

test("frozen programme time does not extend wall-clock sessions", () => {
  let wall = origin;
  const a = createArchive(
    "r2",
    () => origin + 2000,
    undefined,
    () => wall,
  );
  a.record(record(origin));
  const first = a.open("dvr", origin);
  const url = first.playlist.replace("index.m3u8", "0.ts");
  assert.ok(a.read(url));
  wall += 60000;
  assert.equal(a.read(url), null);
  assert.ok(a.open("dvr", origin));
});

for (const region of ["r1", "r2"])
  test(
    region +
      " restores clean segments only after newer withdrawals, including before ingest",
    () => {
      let now = origin + 10000;
      const source = createArchive(region, () => now);
      for (const offset of [0, 2000, 4000])
        source.record(
          record(origin + offset, offset === 4000 ? { untilMs: now + 1 } : {}),
        );
      const ticket = source.open("catchup", origin);
      const backup = source.backup();
      source.revoke(origin + 1999, origin + 2000);
      source.revoke(origin + 6000, origin + 6001);
      const rights = source.withdrawals();
      const expected = { backup: backup.sha256, withdrawals: rights.sha256 };
      now++;
      const restored = restoreArchive(
        region,
        backup.data,
        rights.data,
        expected,
        () => now,
      );
      assert.deepEqual(restored.index(), source.index());
      assert.equal(restored.index().length, 1);
      assert.equal(restored.read(ticket.playlist), null);
      assert.equal(restored.open("catchup", origin), null);
      for (const offset of [0, 6000])
        assert.throws(() => restored.record(record(origin + offset)));
      const live = restored.open("catchup", origin + 2000);
      assert.equal(
        restored.read(live.playlist.replace("index.m3u8", "0.ts")).toString(),
        "clean",
      );
      assert.equal(restored.open("live", origin + 2000), null);
      assert.deepEqual(restored.withdrawals(), source.withdrawals());
    },
  );
test("restore rejects stale, missing, wrong-region and damaged inputs including withdrawn media", () => {
  const clock = () => origin + 10000;
  const source = createArchive("r1", clock);
  source.record(record(origin));
  const stale = source.withdrawals();
  source.revoke(origin + 2000, origin + 3000);
  const backup = source.backup();
  source.revoke(origin, origin + 1);
  const rights = source.withdrawals();
  const expected = { backup: backup.sha256, withdrawals: rights.sha256 };
  for (const journal of [
    undefined,
    stale,
    createArchive("r2", clock).withdrawals(),
    { ...rights, data: stale.data },
  ])
    assert.throws(() =>
      restoreArchive("r1", backup.data, journal?.data, expected, clock),
    );
  for (const data of [
    backup.data.replace("film", "news"),
    backup.data.replace("Y2xlYW4=", "Y2xlYW5="),
  ])
    assert.throws(
      () => restoreArchive("r1", data, rights.data, expected, clock),
      /checksum/,
    );
  assert.throws(
    () =>
      restoreArchive(
        "r1",
        backup.data,
        stale.data,
        { ...expected, withdrawals: stale.sha256 },
        clock,
      ),
    /incomplete rights history/,
  );
  const damaged = backup.data.replace("Y2xlYW4=", "Y2xlYXA=");
  assert.throws(
    () =>
      restoreArchive(
        "r1",
        damaged,
        rights.data,
        {
          ...expected,
          backup: createHash("sha256").update(damaged).digest("hex"),
        },
        clock,
      ),
    /source checksum/,
  );
  assert.throws(() =>
    restoreArchive("r2", backup.data, rights.data, expected, clock),
  );
});
test("a valid journal from the time of backup cannot replace today's independent head", () => {
  const clock = () => origin + 2000;
  const source = createArchive("r1", clock);
  source.record(record(origin));
  const backup = source.backup(),
    stale = source.withdrawals();
  source.revoke(origin, origin + 1);
  const expected = {
    backup: backup.sha256,
    withdrawals: source.withdrawals().sha256,
  };
  assert.throws(
    () => restoreArchive("r1", backup.data, stale.data, expected, clock),
    /checksum/,
  );
});

for (const phase of ["before expiry", "after expiry", "during outage"])
  test("expired slot survives restore: " + phase, () => {
    let now = 5000;
    const clock = () => now;
    const source = createArchive("r1", clock);
    source.record(record(2000, { untilMs: 6000 }));
    const before = source.backup();
    const previous = source.withdrawals();
    now = 7000;
    const journal = phase === "during outage" ? previous : source.withdrawals();
    const snapshot = phase === "after expiry" ? source.backup() : before;
    const recover = (copy, rights) =>
      restoreArchive(
        "r1",
        copy.data,
        rights.data,
        { backup: copy.sha256, withdrawals: rights.sha256 },
        clock,
      );
    const restored = recover(snapshot, journal);
    for (const archive of [
      restored,
      recover(restored.backup(), restored.withdrawals()),
    ]) {
      assert.equal(archive.open("catchup", 2000), null);
      assert.throws(
        () => archive.record(record(2000, { untilMs: 9000 })),
        /invalid clean segment/,
      );
      archive.record(record(4000, { untilMs: 9000 }));
    }
    if (phase === "after expiry")
      assert.throws(
        () => recover(snapshot, previous),
        /incomplete rights history/,
      );
  });
