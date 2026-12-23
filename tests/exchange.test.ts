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
