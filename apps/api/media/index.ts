import { isDeepStrictEqual } from "node:util";
import db from "oracledb";

type Asset = { id: string; origin: string; sha256: string };
export type MediaDraft = {
  name: string;
  episode?: { series: string; number: number };
  source: Asset;
  artwork: Asset;
  tracks: (Asset & { kind: string; language: string; source: string })[];
  rights: { id: string; territory: string; from: string; until: string };
  bundle: { id: string; files: string[]; rights: string };
};
function check(value: unknown): asserts value {
  if (!value) throw Error("Invalid media revision");
}
function fieldsOnly(record: object, ...allowed: string[]) {
  check(Object.keys(record).every((field) => allowed.includes(field)));
}
function key(id: string) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}
function day(value: string) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function snapshot(
  publisher: string,
  title: string,
  base: number,
  actor: string,
  input: MediaDraft,
) {
  check(
    key(publisher) &&
      key(title) &&
      key(actor) &&
      Number.isSafeInteger(base) &&
      base >= 0 &&
      base < 9999999999,
  );
  const data: MediaDraft = JSON.parse(JSON.stringify(input));
  const { name, episode, source, artwork, tracks, rights, bundle } = data;
  fieldsOnly(
    data,
    "name",
    "episode",
    "source",
    "artwork",
    "tracks",
    "rights",
    "bundle",
  );
  if (episode) fieldsOnly(episode, "series", "number");
  fieldsOnly(source, "id", "origin", "sha256");
  fieldsOnly(artwork, "id", "origin", "sha256");
  fieldsOnly(rights, "id", "territory", "from", "until");
  fieldsOnly(bundle, "id", "files", "rights");
  check(typeof name === "string" && name.trim() && name.length <= 200);
  if (episode !== undefined)
    check(
      typeof episode.series === "string" &&
        episode.series.startsWith(`${publisher}/`) &&
        key(episode.series.slice(publisher.length + 1)) &&
        Number.isSafeInteger(episode.number) &&
        episode.number > 0,
    );
  const prefix = `${publisher}/${title}/`;
  const local = (id: string) =>
    typeof id === "string" &&
    id.startsWith(prefix) &&
    key(id.slice(prefix.length));
  check(Array.isArray(tracks) && tracks.length <= 100);
  const files = [source, artwork, ...tracks];
  const ids = files.map((file) => file.id);
  check(new Set([...ids, rights.id, bundle.id]).size === ids.length + 2);
  for (const file of files)
    check(
      local(file.id) &&
        typeof file.origin === "string" &&
        file.origin.trim() &&
        typeof file.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(file.sha256),
    );
  for (const track of tracks) {
    fieldsOnly(track, "id", "origin", "sha256", "source", "language", "kind");
    check(
      track.source === source.id &&
        ["audio", "subtitle"].includes(track.kind) &&
        key(track.language),
    );
  }
  check(
    local(rights.id) &&
      typeof rights.territory === "string" &&
      /^[A-Z]{2}$/.test(rights.territory) &&
      day(rights.from) &&
      day(rights.until) &&
      rights.from < rights.until,
  );
  check(
    local(bundle.id) &&
      bundle.rights === rights.id &&
      Array.isArray(bundle.files) &&
      bundle.files.length === ids.length &&
      ids.every((id) => bundle.files.includes(id)),
  );
  check(Buffer.byteLength(JSON.stringify(data)) <= 65536);
  return { publisher, title, version: base + 1, actor, data };
}
type Revision = ReturnType<typeof snapshot>;
export function compare(before: Revision, after: Revision) {
  check(before.publisher === after.publisher && before.title === after.title);
  const fields = new Set([
    ...Object.keys(before.data),
    ...Object.keys(after.data),
  ] as (keyof MediaDraft)[]);
  return [...fields].filter(
    (field) => !isDeepStrictEqual(before.data[field], after.data[field]),
  );
}

export async function save(
  c: db.Connection,
  ...args: Parameters<typeof snapshot>
) {
  const { publisher, title, version, actor, data } = snapshot(...args);
  try {
    const result = await c.execute(
      `insert into media_revision (publisher_id,title_id,revision_no,actor_id,payload)
select :publisher,:title,:rev,:actor,:payload from dual where :rev =
(select nvl(max(revision_no),0)+1 from media_revision where publisher_id=:publisher and title_id=:title)`,
      {
        publisher,
        title,
        rev: version,
        actor,
        payload: { type: db.CLOB, val: JSON.stringify(data) },
      },
    );
    if (result.rowsAffected !== 1) throw Error("Media revision conflict");
  } catch (error) {
    if ((error as db.DBError).errorNum === 1)
      throw Error("Media revision conflict");
    throw error;
  }
}
export async function read(
  c: db.Connection,
  publisher: string,
  title: string,
  version: number,
) {
  check(
    key(publisher) &&
      key(title) &&
      Number.isSafeInteger(version) &&
      version > 0,
  );
  const row = (
    await c.execute<[string, string, string]>(
      `select actor_id,to_char(created_utc,'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'),payload from media_revision where publisher_id=:publisher and title_id=:title and revision_no=:rev`,
      { publisher, title, rev: version },
      { fetchInfo: { PAYLOAD: { type: db.STRING } } },
    )
  ).rows?.[0];
  if (row)
    return {
      ...snapshot(publisher, title, version - 1, row[0], JSON.parse(row[2])),
      at: row[1],
    };
}
