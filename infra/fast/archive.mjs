import { randomUUID, createHash } from "node:crypto";

const step = 2000;
const week = 7 * 86400000;
const modes = ["dvr", "live", "catchup"];
const fields = [
  "kind",
  "programId",
  "startMs",
  "untilMs",
  "rights",
  "caption",
  "bytes",
];
const cueTime = (i) => "00:00:0" + 2 * i + ".000";
function subtitles(rows) {
  return (
    "WEBVTT\n\n" +
    rows
      .map(
        ({ caption }, i) =>
          cueTime(i) + " --> " + cueTime(i + 1) + "\n" + caption + "\n\n",
      )
      .join("")
  );
}
function manifest(rows, base) {
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  for (const [i, row] of rows.entries()) {
    if (i && rows[i - 1].startMs + step !== row.startMs)
      lines.push("#EXT-X-DISCONTINUITY");
    lines.push(
      "#EXT-X-PROGRAM-DATE-TIME:" + new Date(row.startMs).toISOString(),
      "#EXTINF:2.000,",
      base + i + ".ts",
    );
  }
  return [...lines, "#EXT-X-ENDLIST", ""].join("\n");
}

export function inventoryDecision(
  { region, programId, nowMs },
  inventory = [],
) {
  const fill = inventory.some(
    (c) =>
      c.region === region &&
      c.programId === programId &&
      c.fromMs <= nowMs &&
      nowMs < c.untilMs,
  );
  return { decisionId: randomUUID(), fill };
}

// A bounded synthetic fixture. Only the trusted clean encoder feeds record().
export function createArchive(
  region,
  clock = Date.now,
  decide = inventoryDecision,
  sessionClock = clock,
) {
  if (!["r1", "r2"].includes(region)) throw Error("region");
  const revoked = [],
    removed = new Set(),
    records = new Map(),
    sessions = new Map(),
    deletions = [];
  const prefix = "/archive/" + region + "/";
  function record(input) {
    const { kind, startMs, programId, untilMs, rights, caption, bytes } = input;
    if (
      kind !== "program" ||
      Object.keys(input).some((k) => !fields.includes(k)) ||
      typeof programId !== "string" ||
      !/^[a-z0-9-]{1,64}$/.test(programId) ||
      !Number.isSafeInteger(startMs) ||
      startMs % step ||
      startMs + step > clock() ||
      !Number.isSafeInteger(untilMs) ||
      untilMs <= clock() ||
      startMs + week <= clock() ||
      !Array.isArray(rights) ||
      !rights.length ||
      !rights.every((r) => modes.includes(r)) ||
      typeof caption !== "string" ||
      !caption.length ||
      caption.length > 120 ||
      /[\r\n<>]/.test(caption) ||
      !Buffer.isBuffer(bytes) ||
      !bytes.length ||
      revoked.some(([from, to]) => startMs < to && from < startMs + step) ||
      removed.has(startMs) ||
      records.has(startMs)
    )
      throw Error("invalid clean segment");
    records.set(startMs, {
      startMs,
      programId,
      untilMs: Math.min(startMs + week, untilMs),
      rights: [...rights],
      caption,
      bytes: Buffer.from(bytes),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  function remove(startMs, reason) {
    const row = records.get(startMs);
    records.delete(startMs);
    row.bytes.fill(0);
    deletions.push({ region, startMs, reason, atMs: clock() });
    removed.add(startMs);
    // Expiry forbids re-ingest of the same slot even with a later licence.
    if (reason === "expired") revoked.push([startMs, startMs + step]);
  }
  function revoke(from, to) {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to)
      throw Error("range");
    revoked.push([from, to]);
    for (const t of records.keys())
      if (t < to && from < t + step) remove(t, "withdrawn");
  }
  function purge() {
    const now = clock();
    for (const [t, row] of records)
      if (row.untilMs <= now) remove(t, "expired");
    const wall = sessionClock();
    for (const [key, session] of sessions)
      if (session.expires <= wall || session.times.some((t) => removed.has(t)))
        sessions.delete(key);
  }
  function allowed(t, mode, now) {
    const row = records.get(t);
    return (
      row?.rights.includes(mode) &&
      now < row.untilMs &&
      t + step <= now &&
      (mode === "catchup" || now - t <= 7200000)
    );
  }
  function open(mode, startMs) {
    purge();
    const nowMs = clock();
    if (!allowed(startMs, mode, nowMs)) return null;
    const programId = records.get(startMs).programId;
    const times = [];
    for (let i = 0; i < 3; i++) {
      const t = startMs + i * step;
      if (allowed(t, mode, nowMs) && records.get(t).programId === programId)
        times.push(t);
    }
    const decision = decide({ region, mode, startMs, programId, nowMs });
    if (
      decision?.fill !== false ||
      typeof decision.decisionId !== "string" ||
      !decision.decisionId
    )
      throw Error("local proof requires no fill");
    const id = randomUUID(),
      base = prefix + id + "/";
    sessions.set(id, { times, mode, expires: sessionClock() + 60000 });
    return {
      programId,
      startMs,
      nowMs,
      segmentStartMs: [...times],
      decisionId: decision.decisionId,
      fill: false,
      playlist: base + "index.m3u8",
      captions: base + "captions.vtt",
    };
  }
  function read(url) {
    purge();
    if (!url.startsWith(prefix)) return null;
    const [id, file, ...extra] = url.slice(prefix.length).split("/");
    const session = sessions.get(id);
    if (extra.length || !session) return null;
    const now = clock();
    if (!session.times.every((t) => allowed(t, session.mode, now))) return null;
    const rows = session.times.map((t) => records.get(t));
    if (file === "index.m3u8") return manifest(rows, prefix + id + "/");
    if (file === "captions.vtt") return subtitles(rows);
    if (!/^[012]\.ts$/.test(file) || !rows[file[0]]) return null;
    return Buffer.from(rows[file[0]].bytes);
  }
  function index() {
    purge();
    return [...records.values()]
      .map(({ bytes, ...r }) => ({ ...r, rights: [...r.rights] }))
      .sort((a, b) => a.startMs - b.startMs);
  }
  function withdrawals() {
    purge();
    return seal({ region, ranges: revoked });
  }
  function backup() {
    const rows = index().map((row) => ({
      ...row,
      bytes: records.get(row.startMs).bytes.toString("base64"),
    }));
    return seal({ region, ranges: revoked, rows });
  }
  return {
    record,
    open,
    read,
    revoke,
    purge,
    index,
    deletions,
    withdrawals,
    backup,
  };
}

function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
function seal(value) {
  const data = JSON.stringify(value);
  return { data, sha256: digest(data) };
}
function unpack(region, data, sha256) {
  if (typeof data !== "string" || digest(data) !== sha256)
    throw Error("archive checksum");
  const parsed = JSON.parse(data);
  if (parsed.region !== region || !Array.isArray(parsed.ranges))
    throw Error("archive region or rights");
  return parsed;
}

// Trusted caller supplies the backup checksum and the current journal checksum
// independently of the payloads. Nothing escapes until all rows pass.
export function restoreArchive(
  region,
  backup,
  withdrawals,
  expected,
  clock = Date.now,
  decide = inventoryDecision,
  sessionClock = clock,
) {
  const saved = unpack(region, backup, expected.backup);
  const current = unpack(region, withdrawals, expected.withdrawals);
  if (
    Object.hasOwn(current, "rows") ||
    JSON.stringify(current.ranges.slice(0, saved.ranges.length)) !==
      JSON.stringify(saved.ranges)
  )
    throw Error("incomplete rights history");
  const target = createArchive(region, clock, decide, sessionClock);
  for (const range of current.ranges) {
    if (!Array.isArray(range) || range.length !== 2) throw Error("range");
    target.revoke(...range);
  }
  const now = clock();
  if (!Number.isSafeInteger(now)) throw Error("archive clock");
  for (const { bytes, sha256, ...row } of saved.rows) {
    const buffer = Buffer.from(bytes, "base64");
    if (buffer.toString("base64") !== bytes || digest(buffer) !== sha256)
      throw Error("source checksum");
    if (
      current.ranges.some(
        ([from, to]) => row.startMs < to && from < row.startMs + step,
      )
    )
      continue;
    if (row.untilMs <= now) {
      target.revoke(row.startMs, row.startMs + step);
      continue;
    }
    target.record({ ...row, kind: "program", bytes: buffer });
  }
  return target;
}
