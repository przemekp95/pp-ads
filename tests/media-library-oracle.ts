import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "oracledb";
import { localOracle } from "../packages/contracts/local-oracle.js";
import { save, read, compare } from "../apps/api/media/index.js";
import { draft } from "./media-library-fixture.js";
const publisher = randomUUID();
const input = JSON.parse(
  JSON.stringify(draft()).replaceAll("pp/", `${publisher}/`),
);
async function run<T>(fn: (c: db.Connection) => Promise<T>) {
  const c = await db.getConnection({
    user: "PP_STREAM",
    password: process.env.STREAM_PASS,
    connectString: localOracle(process.env.PP_DB_CONNECT),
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
console.log(
  "Media audit",
  [first, second].map(({ version, actor, at, data }) => ({
    version,
    actor,
    at,
    name: data.name,
  })),
);
