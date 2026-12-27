import { localOracle } from "../dist/packages/contracts/local-oracle.js";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { sign } from "../dist/packages/contracts/sign.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import db from "oracledb";
const origin =
  process.env.PP_PROOF === "1"
    ? "http://127.0.0.1:4318"
    : "http://127.0.0.1:4317";
const video = readFileSync(".local/media/spot.webm");
async function post(path, data, expected = 201, v, actor) {
  const response = await fetch(origin + "/api/v1/" + path, {
    method: "POST",
    headers: {
      origin,
      "Content-Type": Buffer.isBuffer(data) ? "video/webm" : "application/json",
      ...(actor ? { Authorization: "Bearer " + actor } : {}),
      ...(v ? { "If-Match": '"' + v + '"' } : {}),
    },
    body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
  });
  assert.equal(response.status, expected, path);
  return path.endsWith("media")
    ? Buffer.from(await response.arrayBuffer())
    : response.json();
}
const xml = process.argv.includes("--xml")
  ? await import("./vast-live.mjs")
  : undefined;
const digest = await xml?.approveSpot(video);
const author = process.env.AUTHOR_TOKEN;
const campaign = await post(
  "campaigns",
  {
    name: "AVOD smoke",
    publisher: "PP Stream",
    placement: "pre-roll",
    category: "science",
    content: "orbita",
    start: "2025-01-01T00:00:00.000Z",
    end: "2099-01-01T00:00:00.000Z",
    priority: 100,
    cpm: 2000,
    budget: 10000000000,
    daily: 1000000,
    pace: "fast",
    cap: 1,
    url: "https://pp.example/",
  },
  201,
  undefined,
  author,
);
const path = "campaigns/" + campaign.id + "/";
let head = campaign;
async function change(action, data = {}, token = author) {
  head = await post(path + action, data, 201, head.version, token);
}
try {
  await change("spot", video);
  await change("approve", {}, process.env.REVIEWER_TOKEN);
  await change("start");
  const signed = await post("stream/break", { vp9: true });
  const { context } = signed;
  const resign = (diff) =>
    sign({ ...context, ...diff }, process.env.ISSUER_KEY);
  await post("decisions", { ...signed, signature: "0".repeat(64) }, 403);
  await post("decisions", resign({ publisher: "foreign" }), 403);
  await post("decisions", resign({ expires: Date.now() - 1 }), 403);
  await post("decisions/media", signed, 404);
  if (xml) await post("decisions/vast", signed, 404);
  const results = await Promise.all(
    Array.from({ length: 12 }, () => post("decisions", signed)),
  );
  const selected = {
    fill: true,
    campaign: campaign.id,
    spot: head.spot,
    version: 4,
  };
  for (const result of results) assert.deepEqual(result, selected);
  await post("decisions", resign({ placement: "post-roll" }), 409);
  assert.deepEqual(await post("decisions/media", signed), video);
  if (xml) await xml.playXml(signed, selected, digest);
  if (process.argv.includes("--browser"))
    await promisify(execFile)(process.execPath, ["tests/avod.mjs"], {
      env: {
        PP_PROOF: process.env.PP_PROOF,
        PATH: process.env.PATH,
        HOME: process.env.HOME,
      },
    });
  await change("pause");
  assert.deepEqual(await post("decisions", signed), selected);
  const next = await post("stream/break", { vp9: true });
  const other = await post("decisions", next);
  assert.notEqual(other.campaign, campaign.id);
  const empty = await post("stream/break", { vp9: false });
  assert.deepEqual(await post("decisions", empty), { fill: false });
  assert.deepEqual(await post("decisions", empty), { fill: false });
  if (xml) await post("decisions/vast", empty, 404);
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString: localOracle(process.env.PP_DB_CONNECT),
  });
  try {
    for (const [item, reason] of [
      [signed, "selected"],
      [empty, "incompatible_media"],
    ]) {
      assert.deepEqual(
        (
          await c.execute("select reason from ad_choice where occurrence=:id", {
            id: item.context.occurrence,
          })
        ).rows,
        [[reason]],
      );
    }
  } finally {
    await c.close();
  }
  console.log(
    "12 retries = one durable decision, changed context 409, invalid/expired/foreign 403, pause, no-fill, BLOB OK",
  );
} finally {
  if (["approved", "running", "paused"].includes(head.status))
    await change("end");
}
