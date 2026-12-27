import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { draft } from "./media-library-fixture.js";
import { receive, send, reconcile } from "../apps/api/media/exchange.js";

const data = draft();
const files = new Map(data.bundle.files.map((id) => [id, Buffer.from(id)]));
for (const file of [data.source, data.artwork, ...data.tracks])
  file.sha256 = createHash("sha256").update(file.id).digest("hex");
for (const provider of ["A", "B"] as const) {
  const body = { schema: `${provider}/1`, publisher: "pp", id: "film", data };
  const parse = (input: unknown) =>
    receive(provider, "pp", JSON.stringify(input), files);
  test(`${provider} preserves manifest fields and scopes all relations`, () => {
    const local = parse(body);
    assert.equal(local.title, `${provider}_film`);
    assert.equal(local.data.episode?.series, `pp/${provider}_kosmos`);
    assert.equal(local.data.tracks[0].source, `pp/${provider}_film/master`);
    assert.deepEqual(JSON.parse(send(provider, local, files)), body);
    assert.deepEqual(
      reconcile(local, parse(JSON.parse(send(provider, local, files))))
        .differences,
      [],
    );
    assert.throws(() =>
      reconcile(
        local,
        receive(
          provider === "A" ? "B" : "A",
          "pp",
          JSON.stringify({ ...body, schema: provider === "A" ? "B/1" : "A/1" }),
          files,
        ),
      ),
    );
  });
  test(`${provider} rejects duplicate keys even if a later value grants access`, () => {
    const json = JSON.stringify(body);
    for (const ambiguous of [
      json.replace("{", '{"id":"other",'),
      json.replace('"territory":', '"territory":"DE","territor\\u0079":'),
    ])
      assert.throws(
        () => receive(provider, "pp", ambiguous, files),
        /Invalid exchange package/,
      );
  });
  test(`${provider} preserves escaped text, track order and file order at the UTF-8 limit`, () => {
    const input = structuredClone(body);
    input.data.name = 'Żółć: "terytorium": \\';
    input.data.tracks.reverse();
    input.data.tracks[0].language = "en-GB";
    input.data.bundle.files.reverse();
    const json = JSON.stringify(input);
    const padded = json + " ".repeat(65536 - Buffer.byteLength(json));
    const local = receive(provider, "pp", padded, files);
    assert.deepEqual(JSON.parse(send(provider, local, files)), input);
    assert.throws(() => receive(provider, "pp", padded + " ", files));
    assert.throws(() => send(provider === "A" ? "B" : "A", local, files));
    assert.deepEqual(reconcile(parse(body), local).editorial.sort(), [
      "bundle",
      "name",
      "tracks",
    ]);
  });
  test(`${provider} rejects partial, extra and corrupted files in both directions`, () => {
    const local = parse(body);
    const missing = new Map(files);
    missing.delete(data.artwork.id);
    const extra = new Map(files).set("pp/film/other", Buffer.from("extra"));
    const corrupt = new Map(files).set(data.tracks[1].id, Buffer.from("wrong"));
    for (const invalid of [missing, extra, corrupt]) {
      assert.throws(() =>
        receive(provider, "pp", JSON.stringify(body), invalid),
      );
      assert.throws(() => send(provider, local, invalid));
    }
  });
  test(`${provider} rejects excessive depth before traversing a manifest`, () => {
    const deep = "[".repeat(10000) + "]".repeat(10000);
    const json = JSON.stringify(body).replace('"Orbita"', deep);
    assert.throws(
      () => receive(provider, "pp", json, files),
      /Invalid exchange package/,
    );
  });
  test(`${provider} rejects invalid imports`, () => {
    for (const change of [
      { schema: "A/2" },
      { publisher: "foreign" },
      { extra: 1 },
      { id: "x" },
      { data: { ...data, name: "a".repeat(70000) } },
      { data: { ...data, rights: { ...data.rights, from: "2030-02-30" } } },
      {
        data: {
          ...data,
          tracks: data.tracks.map((t) => ({ ...t, language: "000" })),
        },
      },
      { data: { ...data, source: { ...data.source, sha256: "b".repeat(64) } } },
    ])
      assert.throws(() => parse({ ...body, ...change }));
  });
  test(`${provider} narrows rights even with editorial conflicts`, () => {
    const before = parse(body);
    const diff = (rights: typeof data.rights) =>
      reconcile(
        before,
        parse({ ...body, data: { ...data, name: "Nowy", rights } }),
      );
    const result = diff({
      ...data.rights,
      from: "2030-03-01",
      until: "2032-01-01",
    });
    assert.deepEqual(result.editorial, ["name"]);
    assert.deepEqual(result.access, {
      territory: "PL",
      from: "2030-03-01",
      until: "2031-01-01",
    });
    assert.equal(diff({ ...data.rights, territory: "DE" }).access, null);
    assert.equal(
      diff({ ...data.rights, from: "2031-01-01", until: "2032-01-01" }).access,
      null,
    );
  });
}
