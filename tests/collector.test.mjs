import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  mkdirSync,
  appendFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

test("separate local collector ignores noise, rejects unsafe rows and drains split lines before exit", async (t) => {
  const cwd = mkdtempSync(tmpdir() + "/collector-");
  const dir = ".local/ness.test";
  const prefix = cwd + "/" + dir + "/";
  mkdirSync(prefix, { recursive: true });
  const server = {
    service: "ads",
    kind: "server",
    trace: "a".repeat(32),
    span: "b".repeat(16),
    parent: "c".repeat(16),
    status: 201,
  };
  const hub = {
    ...server,
    service: "hub",
    kind: "client",
    status: 504,
    timeout: true,
    attempt: 1,
  };
  const client = { ...server, service: "stream", kind: "client" };
  delete client.status;
  const write = (service, s) => appendFileSync(prefix + service + ".log", s);
  write("ads", "noise\n" + "x".repeat(70000) + "\n");
  for (const bad of [
    { ...server, token: "redacted" },
    { ...server, status: "email" },
    { ...server, kind: ["server"] },
    { ...server, trace: "0".repeat(32) },
    { ...server, span: "BAD" },
    { ...server, service: "stream" },
    { ...server, attempt: 1 },
  ])
    write("ads", JSON.stringify(bad) + "\n");
  write("hub", JSON.stringify({ ...hub, timeout: "true" }) + "\n");
  write("ads", JSON.stringify(server) + "\n");
  write(
    "hub",
    JSON.stringify({ ...hub, attempt: 3 }) +
      "\n" +
      JSON.stringify(hub).slice(0, 40),
  );
  const child = spawn(
    process.execPath,
    [new URL("./collector.mjs", import.meta.url).pathname, dir],
    { cwd, stdio: "ignore" },
  );
  const exit = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    await exit;
    rmSync(cwd, { recursive: true });
  });
  for (
    let i = 0;
    i < 100 &&
    !existsSync(prefix + "collector.ready") &&
    child.exitCode === null;
    i++
  )
    await delay(20);
  assert.ok(existsSync(prefix + "collector.ready"));
  assert.deepEqual(
    JSON.parse(readFileSync(prefix + "spans.jsonl", "utf8")),
    server,
  );
  write("hub", JSON.stringify(hub).slice(40) + "\n");
  write("stream", JSON.stringify(client) + "\n");
  const consumer = {
    ...client,
    kind: "consumer",
    attempt: 2,
    status: "timeout",
  };
  write("stream", JSON.stringify(consumer) + "\n");
  write("stream", JSON.stringify({ ...consumer, status: "unknown" }) + "\n");
  child.kill("SIGTERM");
  assert.deepEqual(await exit, [0, null]);
  assert.ok(existsSync(prefix + "collector.stopped"));
  const rows = readFileSync(prefix + "spans.jsonl", "utf8")
    .trim()
    .split("\n")
    .map((x) => JSON.parse(x));
  assert.deepEqual(
    rows.sort((a, b) => a.service.localeCompare(b.service)),
    [server, hub, client, consumer],
  );
});
