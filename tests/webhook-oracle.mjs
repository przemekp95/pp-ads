import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { connect } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import db from "oracledb";
import { localOracle } from "../dist/packages/contracts/local-oracle.js";
const token = process.env.HOOK_RUN;
assert.ok(token && /^[a-zA-Z0-9_-]{1,48}$/.test(token));
const port = process.env.PP_SERVICE === "stream" ? 4322 : 4318,
  host = "127.0.0.1";
const path = "/api/v1/hooks/";
const original = { id: token, resource: token, version: 2 };
function signed(source, data, offset = 0) {
  const time = String(Math.floor(Date.now() / 1000) + offset);
  const body = JSON.stringify(data);
  const signature = createHmac("sha256", process.env[`HOOK_${source}_KEY`])
    .update(`${source}.${time}.${body}`)
    .digest("hex");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "x-hook-time": time,
      "x-hook-signature": signature,
    },
  };
}
async function send(source, data, expected, offset = 0, tamper = false) {
  const req = signed(source, data, offset);
  if (tamper) req.body += " ";
  const result = await fetch(`http://${host}:${port}${path}${source}`, {
    method: "POST",
    ...req,
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(result.status, expected);
  const outcome = expected === 200 ? (await result.json()).outcome : expected;
  console.log(source, data.id, data.version, outcome);
  return outcome;
}
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString: localOracle(process.env.PP_DB_CONNECT),
});
async function rows(table, fields) {
  return (
    await c.execute(
      "select " +
        fields +
        " from " +
        table +
        " where resource_id=:token order by 1,2",
      { token },
    )
  ).rows;
}
async function loseAck() {
  const { headers, body } = signed("A", original);
  const socket = connect({ host, port });
  try {
    await once(socket, "connect");
    socket.pause();
    socket.write(
      [
        `POST ${path}A HTTP/1.1`,
        `Host: ${host}:${port}`,
        `Content-Length: ${Buffer.byteLength(body)}`,
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        "",
        body,
      ].join("\r\n"),
    );
    for (let i = 0; i < 100; i++) {
      if ((await rows("hook_inbox", "source_id,event_id")).length) return;
      await delay(100);
    }
    assert.fail("no independent commit observed");
  } finally {
    socket.destroy();
  }
}
try {
  const phase = process.argv[2];
  assert.ok(["before", "after", "outage"].includes(phase));
  if (phase === "before") {
    await send("A", original, 401, -600);
    await send("A", original, 401, 0, true);
    assert.deepEqual(await rows("hook_inbox", "source_id,event_id"), []);
    await loseAck();
  } else if (phase === "outage") {
    await send("A", { ...original, id: token + "outage", version: 3 }, 500);
  } else {
    assert.equal(await send("A", original, 200), "duplicate");
    await send("A", { ...original, version: 3 }, 409);
    assert.equal(
      await send("A", { ...original, id: `${token}old`, version: 1 }, 200),
      "stale",
    );
    const duplicates = await Promise.all([
      send("B", original, 200),
      send("B", original, 200),
    ]);
    assert.deepEqual(duplicates.sort(), ["applied", "duplicate"]);
  }
  const expected =
    phase === "before"
      ? [["A", 2]]
      : [
          ["A", 2],
          ["B", 2],
        ];
  const outbox = await rows(
    "hook_outbox",
    "source_id,event_id,resource_version",
  );
  assert.deepEqual(
    outbox,
    expected.map(([s, v]) => [s, token, v]),
  );
  assert.deepEqual(
    await rows("hook_resource", "source_id,resource_version"),
    expected,
  );
  const inbox = await rows(
    "hook_inbox",
    "source_id,event_id,resource_version,outcome",
  );
  const received = outbox.map((row) => [...row, "applied"]);
  if (phase !== "before")
    received.splice(1, 0, ["A", `${token}old`, 1, "stale"]);
  assert.deepEqual(inbox, received);
  console.log({ phase, inbox, outbox });
} finally {
  await c.close();
}
