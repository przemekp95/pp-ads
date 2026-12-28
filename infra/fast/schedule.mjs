import { pagePath } from "./page-path.mjs";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
const catalog = {
  orbita1: ["Orbita I", 30],
  studio: ["Studio", 0],
  orbita3: ["Orbita III", 30],
  short: ["Sygnał", 2],
  expired: ["Archiwum", 30, Date.UTC(2020, 0)],
};
const day = 86400000;
const warsaw = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Warsaw",
  dateStyle: "short",
  timeStyle: "long",
});
function check(condition, label) {
  if (!condition) throw new RangeError(label);
}
function duration(n) {
  return Number.isInteger(n) && n >= 2 && n <= 3600 && n % 2 === 0;
}
function compile(draft, days) {
  const { startMs, items, extensions = {} } = draft;
  check(
    Number.isSafeInteger(startMs) &&
      startMs % 1000 === 0 &&
      startMs >= Date.UTC(2020, 0) &&
      startMs < Date.UTC(2036, 0),
    "UTC",
  );
  check(Array.isArray(items) && items.length && items.length <= 120, "items");
  let offset = 0;
  for (const item of items) {
    check(
      Object.keys(item).every((k) =>
        ["asset", "seconds", "offset"].includes(k),
      ),
      "item",
    );
    const { asset, seconds, offset: at = offset } = item;
    check(at === offset, at > offset ? "gap" : "collision");
    check(typeof asset === "string" && Object.hasOwn(catalog, asset), "asset");
    const [, fixed, until = Date.UTC(2036, 0)] = catalog[asset];
    check(duration(seconds) && (!fixed || seconds === fixed), "duration");
    check(startMs + 7 * day + 3600000 <= until, "rights");
    offset += seconds;
  }
  check(offset <= 86400, "cycle");
  const slots = [],
    endMs = startMs + days * day;
  let time = startMs,
    matched = 0;
  while (time < endMs) {
    const { asset, seconds } = items[slots.length % items.length];
    const [title, fixed, until = Date.UTC(2036, 0)] = catalog[asset];
    const id = "tv-" + startMs + "-" + slots.length + "-" + asset;
    const extra = Object.hasOwn(extensions, id) ? extensions[id] : 0;
    if (extra !== 0) {
      check(
        !fixed && duration(extra) && duration(seconds + extra),
        "extension",
      );
      matched++;
    }
    const end = time + 1000 * (seconds + extra);
    check(end <= until, "rights");
    slots.push({
      id,
      asset,
      title,
      kind: fixed ? "vod" : "live",
      startMs: time,
      endMs: end,
      startUtc: new Date(time).toISOString(),
      endUtc: new Date(end).toISOString(),
      local: warsaw.format(time),
    });
    time = end;
  }
  // An earlier extension can push a later, already extended slot beyond midnight.
  if (matched !== Object.keys(extensions).length) {
    check(days === 1, "extensions");
    compile(draft, 7);
  }
  const revision = createHash("sha256")
    .update(JSON.stringify({ draft, catalog }))
    .digest("hex");
  return { revision, draft, startMs, endMs, slots };
}
export const approve = (draft) => compile(draft, 1);
export const epg = (draft) => compile(draft, 7);
export function readSchedule(dir = ".local/pp-tv") {
  const path = dir + "/schedule.json";
  return existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { revision: null, audit: [] };
}
export function change(dir, input, now = Date.now()) {
  const previous = readSchedule(dir);
  check(input.revision === previous.revision, "revision");
  check(
    typeof input.reason === "string" &&
      input.reason.trim() &&
      input.reason.length <= 160,
    "reason",
  );
  const restoring = Object.hasOwn(input, "restoreRevision");
  let draft = input.draft;
  if (restoring) {
    check(
      Object.keys(input).every((key) =>
        ["revision", "reason", "restoreRevision"].includes(key),
      ) &&
        typeof input.restoreRevision === "string" &&
        input.restoreRevision !== previous.revision,
      "restore",
    );
    const source = previous.audit.find(
      (row) => row.revision === input.restoreRevision,
    );
    check(
      source?.draft && approve(source.draft).revision === source.revision,
      "restore",
    );
    check(
      source.draft.items.every((item) => item.seconds >= 10),
      "pilot-duration",
    );
    draft = { startMs: source.draft.startMs, items: source.draft.items };
  }
  if (draft) {
    check(
      Object.keys(draft).every((k) => ["startMs", "items"].includes(k)) &&
        !("id" in input),
      "draft",
    );
    if (previous.revision)
      draft = { ...draft, version: previous.audit.length + 1 };
  } else {
    const { id, seconds } = input;
    const slot = approve(previous.draft).slots.find((s) => s.id === id);
    check(
      slot?.kind === "live" && slot.endMs > now && duration(seconds),
      "live",
    );
    const extensions = { ...previous.draft.extensions };
    extensions[id] = (extensions[id] ?? 0) + seconds;
    draft = { ...previous.draft, extensions };
  }
  const { revision } = approve(draft);
  const event = {
    at: new Date(now).toISOString(),
    operator: "local-director",
    reason: input.reason,
    previous: previous.revision,
    revision,
    ...(input.draft || restoring
      ? { draft }
      : { id: input.id, seconds: input.seconds }),
    ...(restoring ? { restoreRevision: input.restoreRevision } : {}),
  };
  const state = { revision, draft, audit: [...previous.audit, event] };
  mkdirSync(dir, { recursive: true });
  const tmp = dir + "/" + randomUUID() + ".tmp";
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flush: true });
  renameSync(tmp, dir + "/schedule.json");
  return state;
}
export async function scheduleRoute(
  req,
  res,
  dir = ".local/pp-tv",
  running = () => false,
) {
  const path = pagePath(req);
  if (
    ![
      "/schedule",
      "/tv-locale.js",
      "/schedule.js",
      "/schedule.css",
      "/schedule/state",
      "/schedule/plan",
      "/schedule/epg",
      "/schedule/audit",
    ].includes(path)
  )
    return false;
  function send(type, value) {
    res.setHeader("content-type", type + "; charset=utf-8");
    res.end(value);
    return true;
  }
  const json = (value) => send("application/json", JSON.stringify(value));
  try {
    if (req.method === "POST") {
      check(
        path === "/schedule/state" &&
          req.headers["content-type"] === "application/json",
        "request",
      );
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        body += part;
        check(body.length <= 16384, "size");
      }
      const input = JSON.parse(body);
      check(!running(), "on-air");
      if (input.draft)
        check(
          input.draft.items.every((i) => i.seconds >= 10),
          "pilot-duration",
        );
      const state = change(dir, input);
      return json({ revision: state.revision });
    }
    if (path === "/schedule")
      return send(
        "text/html",
        readFileSync(new URL("./schedule.html", import.meta.url)),
      );
    if (path === "/schedule.js" || path === "/tv-locale.js")
      return send(
        "text/javascript",
        readFileSync(new URL("." + path, import.meta.url)),
      );
    if (path === "/schedule.css")
      return send(
        "text/css",
        readFileSync(new URL("./schedule.css", import.meta.url)),
      );
    const { revision, draft, audit } = readSchedule(dir);
    if (path === "/schedule/state")
      return json({ revision, draft, count: audit.length });
    if (path === "/schedule/audit") return json(audit);
    check(revision, "empty");
    const plan = path === "/schedule/plan" ? approve(draft) : epg(draft);
    check(plan.revision === revision, "revision");
    return json(plan);
  } catch (e) {
    res.statusCode = ["revision", "on-air"].includes(e.message)
      ? 409
      : e.message === "empty"
        ? 404
        : 422;
    return json({ error: e instanceof RangeError ? e.message : "invalid" });
  }
}
