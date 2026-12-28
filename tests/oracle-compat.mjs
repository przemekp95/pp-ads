import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { fork, execFileSync } from "node:child_process";
import { once } from "node:events";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateDecisions } from "../dist/apps/api/ads/index.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { sign } from "../dist/packages/contracts/sign.js";
import { seedCampaign } from "./ads-fixture.mjs";
import { previous, withPrevious } from "./oracle-compat-build.mjs";
import { inspect } from "./oracle-compat-proof.mjs";

const issuer = randomBytes(32).toString("hex");
async function message(worker, command) {
  const incoming = once(worker, "message", {
    signal: AbortSignal.timeout(15000),
  });
  if (command) worker.send(command);
  return (await incoming)[0];
}
function launch(dir) {
  return fork(new URL("./oracle-compat-worker.mjs", import.meta.url), [], {
    cwd: dir,
    env: { PATH: process.env.PATH, PP_TEMPO: "0" },
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
}
async function stop(worker, crash = false) {
  const exit = once(worker, "exit", { signal: AbortSignal.timeout(10000) });
  if (crash) worker.kill("SIGKILL");
  else worker.send("close");
  assert.deepEqual(await exit, crash ? [null, "SIGKILL"] : [0, null]);
}
function send(origin, path, body) {
  return fetch(origin + "/api/v1/decisions" + path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
}
async function post(origin, path, body) {
  const res = await send(origin, path, body);
  assert.equal(res.status, 201);
  return res.json();
}
async function schema(previousAds) {
  await previousAds.migrateHouse();
  await previousAds.migrateDecisions();
  await transaction((c) => seedCampaign(c, "proof"));
  const objects = () =>
    transaction(
      async (c) =>
        (
          await c.execute(`select object_name,status from user_objects
 where object_name in ('AD_REVIEW_EXCLUSION','AD_REVIEW_ORIGINAL','AD_REVIEW_SEALED')
 and object_type in ('TABLE','TRIGGER') order by 1`)
        ).rows,
    );
  assert.deepEqual(await objects(), []);
  await migrateDecisions();
  const expected = [
    "AD_REVIEW_EXCLUSION",
    "AD_REVIEW_ORIGINAL",
    "AD_REVIEW_SEALED",
  ].map((name) => [name, "VALID"]);
  assert.deepEqual(await objects(), expected);
  await previousAds.migrateDecisions();
  assert.deepEqual(await objects(), expected);
}
async function exercise(dir, login) {
  const writer = launch(dir);
  let frame;
  try {
    const origin = await message(writer, { issuer, login });
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const ticket = sign(
      {
        publisher: "PP Stream",
        category: "science",
        placement: "pre-roll",
        content: "orbita",
        occurrence: randomUUID(),
        session: randomUUID(),
        scope: "session",
        rights: true,
        codecs: ["vp9"],
        maxSeconds: 10,
        expires: Date.now() + 60000,
        evidence: "csai",
      },
      issuer,
    );
    assert.equal((await post(origin, "", ticket)).fill, true);
    assert.equal(await message(writer, "arm"), "armed");
    frame = {
      ...ticket,
      event: {
        id: randomUUID(),
        type: "first-frame",
        source: "player",
        mode: "csai",
        frames: 1,
        mediaMs: 0,
        atMs: Date.now(),
        automated: false,
      },
    };
    const committed = message(writer);
    const outcome = send(origin, "/confirm", frame).then(
      (res) => res.status,
      (err) => err.cause?.code,
    );
    assert.equal(await committed, "committed");
    const debit = await transaction((c) => inspect(c, frame));
    await stop(writer, true);
    const code = await outcome;
    assert.ok(
      ["UND_ERR_SOCKET", "ECONNRESET"].includes(code),
      "expected interrupted HTTP connection, got " + code,
    );
    console.log({ phase: "lost receipt", debit, code });
  } finally {
    if (writer.exitCode === null && !writer.killed) writer.kill("SIGKILL");
  }
  const reader = launch(dir);
  try {
    const origin = await message(reader, { issuer, login });
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const before = await transaction((c) => inspect(c, frame));
    const result = await post(origin, "/confirm", frame);
    assert.equal(result.duplicate, true);
    assert.equal(result.state, "spent");
    assert.equal(result.verdict, "accepted");
    assert.equal(result.spentMicros, before);
    await stop(reader);
    const after = await transaction((c) => inspect(c, frame));
    console.log({ phase: "retry", before, after, duplicate: true });
  } finally {
    if (reader.exitCode === null && !reader.killed) reader.kill("SIGKILL");
  }
}

await withPrevious(async (dir, ads) => {
  console.log({
    previous,
    current: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    node: process.version,
    driver: db.versionString,
    thin: db.thin,
  });
  assert.equal(db.thin, true);
  const close = await isolatedOracle(async (login) => {
    await schema(ads);
    await exercise(dir, login);
  });
  await close();
});
