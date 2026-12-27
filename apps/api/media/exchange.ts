import { createHash } from "node:crypto";
import { snapshot, compare, type MediaDraft } from "./index.js";

type Provider = "A" | "B";
type Files = ReadonlyMap<string, Uint8Array>;
type Entry = { publisher: string; title: string; data: MediaDraft };

function requireValid(value: unknown): asserts value {
  if (!value) throw Error("Invalid exchange package");
}
function rename(
  { publisher, title, data }: Entry,
  next: string,
  series: (id: string) => string,
) {
  const copy = structuredClone(data);
  const mapped = (id: string) =>
    publisher +
    "/" +
    next +
    "/" +
    id.slice(publisher.length + title.length + 2);
  if (copy.episode)
    copy.episode.series = `${publisher}/${series(copy.episode.series.slice(publisher.length + 1))}`;
  for (const item of [
    copy.source,
    copy.artwork,
    ...copy.tracks,
    copy.bundle,
    copy.rights,
  ])
    item.id = mapped(item.id);
  for (const track of copy.tracks) track.source = copy.source.id;
  copy.bundle.files = copy.bundle.files.map(mapped);
  copy.bundle.rights = copy.rights.id;
  return snapshot(publisher, next, 0, "exchange", copy).data;
}

// In valid JSON each colon outside a string introduces one object member.
// JSON.parse collapses repeated keys, including equivalent Unicode escapes.
function memberCount(json: string) {
  let count = 0;
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === "\\") i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted) {
      // The deepest valid path is envelope → data → tracks → track.
      if (json[i] === "{" || json[i] === "[") {
        depth++;
        requireValid(depth <= 4);
      } else if (json[i] === "}" || json[i] === "]") depth--;
      else if (json[i] === ":") count++;
    }
  }
  return count;
}

export function receive(
  provider: Provider,
  publisher: string,
  json: string,
  files: Files,
): Entry {
  requireValid(
    (provider === "A" || provider === "B") && Buffer.byteLength(json) <= 65536,
  );
  const body = JSON.parse(json);
  requireValid(
    memberCount(json) === memberCount(JSON.stringify(body)) &&
      body.schema === `${provider}/1` &&
      body.publisher === publisher &&
      Object.keys(body).length === 4,
  );
  const revision = snapshot(publisher, body.id, 0, "exchange", body.data);
  const { source, artwork, tracks } = revision.data;
  requireValid(files.size === tracks.length + 2);
  for (const track of tracks)
    requireValid(/^[a-z]{2,3}(-[A-Z]{2})?$/.test(track.language));
  for (const asset of [source, artwork, ...tracks]) {
    const bytes = files.get(asset.id);
    requireValid(
      bytes?.byteLength &&
        bytes.byteLength <= 16777216 &&
        createHash("sha256").update(bytes).digest("hex") === asset.sha256,
    );
  }
  const scope = (id: string) => `${provider}_${id}`;
  const title = scope(body.id);
  return { publisher, title, data: rename(revision, title, scope) };
}

export function send(provider: Provider, local: Entry, files: Files) {
  const unScope = (id: string) => {
    requireValid(id.startsWith(`${provider}_`));
    return id.slice(2);
  };
  const { publisher, title, data } = local;
  const revision = snapshot(publisher, title, 0, "exchange", data);
  const id = unScope(title);
  const json = JSON.stringify({
    schema: `${provider}/1`,
    publisher,
    id,
    data: rename(revision, id, unScope),
  });
  receive(provider, publisher, json, files);
  return json;
}

export function reconcile(before: Entry, incoming: Entry) {
  const revision = (entry: Entry) =>
    snapshot(entry.publisher, entry.title, 0, "exchange", entry.data);
  const differences = compare(revision(before), revision(incoming));
  const a = before.data.rights,
    b = incoming.data.rights;
  // Validated YYYY-MM-DD strings sort chronologically without numeric coercion.
  const [, from] = [a.from, b.from].sort();
  const [until] = [a.until, b.until].sort();
  return {
    differences,
    editorial: differences.filter((key) => key !== "rights"),
    access:
      a.territory === b.territory && from < until
        ? { territory: a.territory, from, until }
        : null,
  };
}
