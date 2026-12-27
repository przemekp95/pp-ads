import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, compare } from "../apps/api/media/index.js";
import { draft } from "./media-library-fixture.js";
test("editing a title keeps previous tracks and audit", () => {
  const input = draft();
  const first = snapshot("pp", "film", 0, "anna", input);
  input.name = "Orbita II";
  input.tracks[0].language = "de";
  const second = snapshot("pp", "film", 1, "jan", input);
  assert.deepEqual(first.data, draft());
  assert.deepEqual(compare(first, second), ["name", "tracks"]);
  assert.equal(first.actor, "anna");
  assert.equal(second.version, 2);
  assert.throws(() => compare(first, { ...second, publisher: "other" }));
});
test("rejects orphan tracks, cross-title links, invalid hashes and incomplete packages", () => {
  for (const corrupt of [
    (d: ReturnType<typeof draft>) => (d.tracks[0].source = "pp/film/missing"),
    (d: ReturnType<typeof draft>) => (d.episode.series = "other/kosmos"),
    (d: ReturnType<typeof draft>) => (d.bundle.rights = "pp/other/license"),
    (d: ReturnType<typeof draft>) => d.bundle.files.pop(),
    (d: ReturnType<typeof draft>) => (d.artwork.sha256 = ""),
    (d: ReturnType<typeof draft>) => (d.rights.until = d.rights.from),
    (d: ReturnType<typeof draft>) => (d.bundle.id = "other/film/bundle"),
    (d: ReturnType<typeof draft>) => d.tracks.push(d.tracks[0]),
  ]) {
    const data = draft();
    corrupt(data);
    assert.throws(() => snapshot("pp", "film", 0, "anna", data));
  }
});
test("unrecognised links cannot bypass ownership checks", () => {
  const input = draft();
  Object.assign(input.tracks[0], { titleId: "other/title" });
  assert.throws(() => snapshot("pp", "film", 0, "anna", input));
});

test("foreign assets cannot be imported even when every link in the bundle agrees", () => {
  for (const field of ["source", "artwork", "tracks", "rights"] as const) {
    const data = draft();
    const asset = field === "tracks" ? data.tracks[0] : data[field];
    const foreign = JSON.parse(
      JSON.stringify(data).replaceAll(asset.id, asset.id.replace("pp/", "qq/")),
    );
    assert.throws(
      () => snapshot("pp", "film", 0, "anna", foreign),
      /Invalid media revision/,
    );
  }
});

test("a standalone film can become an episode without rewriting its prior release", () => {
  const { episode, ...film } = draft();
  const first = snapshot("pp", "film", 0, "anna", film);
  const next = snapshot("pp", "film", 1, "jan", { ...film, episode });
  assert.deepEqual(compare(first, next), ["episode"]);
  assert.deepEqual(compare(next, first), ["episode"]);
  assert.equal(first.data.episode, undefined);
  assert.throws(() => compare(first, { ...next, title: "other" }));
});
