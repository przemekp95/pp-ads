import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "oracledb";
import { localOracle } from "../packages/contracts/local-oracle.js";
import { save, read, compare } from "../apps/api/media/index.js";
import { draft } from "./media-library-fixture.js";
const ram = process.argv[2] === "--ram";
const address = process.argv[3];
if (ram) assert.match(address, /^127\.0\.0\.1:[0-9]{1,5}$/);
const connectString = ram
  ? address + "/FREEPDB1"
  : localOracle(process.env.PP_DB_CONNECT);
const publisher = randomUUID();
const input = JSON.parse(
  JSON.stringify(draft()).replaceAll("pp/", `${publisher}/`),
);
async function run<T>(fn: (c: db.Connection) => Promise<T>) {
  const c = await db.getConnection({
    user: "PP_STREAM",
    password: process.env.STREAM_PASS,
    connectString,
  });
  try {
    const result = await fn(c);
    await c.commit();
    return result;
  } finally {
    await c.close();
  }
}
await run((c) => save(c, publisher, "film", 0, "anna", input));
const original = await run((c) => read(c, publisher, "film", 1));
assert.ok(original);
assert.deepEqual(original.data, input);
input.name = "Orbita II";
const results = await Promise.allSettled(
  ["jan", "ola"].map((actor) =>
    run((c) => save(c, publisher, "film", 1, actor, input)),
  ),
);
assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
const winner = results.findIndex((r) => r.status === "fulfilled");
const loser = results[1 - winner];
assert.ok(
  loser.status === "rejected" &&
    loser.reason.message === "Media revision conflict",
);
const first = await run((c) => read(c, publisher, "film", 1));
const second = await run((c) => read(c, publisher, "film", 2));
assert.ok(first && second);
assert.deepEqual(first, original);
assert.deepEqual(second.data, input);
for (const revision of [first, second]) {
  assert.equal(new Date(revision.at).toISOString(), revision.at);
}
assert.equal(second.actor, ["jan", "ola"][winner]);
assert.equal(first.actor, "anna");
assert.equal(first.data.name, "Orbita");
assert.equal(second.data.name, "Orbita II");
assert.deepEqual(compare(first, second), ["name"]);
assert.equal(await run((c) => read(c, randomUUID(), "film", 1)), undefined);
await assert.rejects(
  run((c) => save(c, publisher, "film", 3, "ola", input)),
  /conflict/,
);
assert.equal(await run((c) => read(c, publisher, "film", 3)), undefined);
// Retry after an unknown commit outcome must not create another revision.
await assert.rejects(
  run((c) => save(c, publisher, "film", 1, second.actor, input)),
  /conflict/,
);
assert.deepEqual(await run((c) => read(c, publisher, "film", 2)), second);
await run(async (c) => {
  await save(c, publisher, "film", 2, "ola", input);
  await c.rollback();
});
assert.equal(await run((c) => read(c, publisher, "film", 3)), undefined);
console.log(
  "Media audit",
  [first, second].map(({ version, actor, at, data }) => ({
    version,
    actor,
    at,
    name: data.name,
  })),
);

// Keep the larger cohort off persistent databases.
if (ram) {
  const valid = Array.from({ length: 80 }, (_, i) => packageFor(i));
  await run(async (c) => {
    for (const { title, data } of valid) {
      await save(c, publisher, title, 0, "anna", data);
      await save(c, publisher, title, 1, "jan", {
        ...data,
        name: data.name + " II",
      });
    }
    for (let i = 80; i < 100; i++) {
      const { title, data } = packageFor(i);
      switch (i % 5) {
        case 0:
          data.tracks[0].source += "-missing";
          break;
        case 1:
          data.tracks[1].source = valid[0].data.source.id;
          break;
        case 2:
          data.episode.series = "other/kosmos";
          break;
        case 3:
          data.bundle.files.pop();
          break;
        case 4:
          data.bundle.rights = valid[0].data.rights.id;
          break;
      }
      await assert.rejects(
        save(c, publisher, title, 0, "anna", data),
        /Invalid media revision/,
      );
    }
  });
  await run(async (c) => {
    for (const { title, data } of valid) {
      const one = await read(c, publisher, title, 1);
      const two = await read(c, publisher, title, 2);
      assert.ok(one && two);
      assert.deepEqual(one.data, data);
      assert.deepEqual(two.data, { ...data, name: data.name + " II" });
      assert.deepEqual(compare(one, two), ["name"]);
      assert.equal(one.actor, "anna");
      assert.equal(two.actor, "jan");
    }
    const count = await c.execute<[number]>(
      "select count(*) from media_revision where publisher_id=:publisher and title_id <> 'film'",
      { publisher },
    );
    assert.equal(count.rows?.[0][0], 160);
  });
  console.log(
    "M.1 metadata: 80 pairs restored, 20 rejected, 160 committed revisions",
  );
}

function packageFor(i: number) {
  const title = "episode-" + (i + 1);
  const data: ReturnType<typeof draft> = JSON.parse(
    JSON.stringify(draft())
      .replaceAll("pp/", publisher + "/")
      .replaceAll("/film/", "/" + title + "/"),
  );
  data.episode.number = i + 1;
  data.name += " " + (i + 1);
  return { title, data };
}
