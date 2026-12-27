import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import test from "node:test";
import { send, reconcile } from "../dist/apps/api/media/exchange.js";
import { receiveViaHub } from "../dist/apps/api/media/hub.js";

function fixture(provider, name) {
  return readFileSync(
    `apps/hub/src/test/resources/${provider}-${name}.json`,
    "utf8",
  );
}

function args(provider) {
  const input = fixture(provider, "input");
  const files = new Map(
    JSON.parse(input).data.bundle.files.map((id) => [id, Buffer.from(id)]),
  );
  return [provider, "pp", input, files];
}

test("A and B require live Java agreement and local file integrity", async () => {
  const jar = spawn("java", ["-jar", "apps/hub/target/media-hub-0.1.0.jar"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(jar, "exit");
  const lines = createInterface({ input: jar.stdout });
  const timeout = setTimeout(() => jar.kill(), 30000);
  try {
    let ready = false;
    for await (const line of lines) {
      if (line.includes("Started Hub in")) {
        ready = true;
        break;
      }
    }
    assert.ok(ready, "Java Hub failed startup (requires free port 18093)");
    for (const provider of ["A", "B"]) {
      const input = args(provider);
      const local = await receiveViaHub(...input);
      assert.deepEqual(local, JSON.parse(fixture(provider, "expected")));
      const exported = send(provider, local, input[3]);
      assert.deepEqual(JSON.parse(exported), JSON.parse(input[2]));
      const imported = await receiveViaHub(provider, "pp", exported, input[3]);
      assert.deepEqual(reconcile(local, imported).differences, []);
      input[3].clear();
      await assert.rejects(receiveViaHub(...input), /Invalid exchange package/);
    }
    const rejected = args("A");
    rejected[2] = rejected[2].replace("{", '{"id":"film",');
    await assert.rejects(
      receiveViaHub(...rejected),
      /Invalid exchange package/,
    );
    // Exercise Java independently now that the codec stops duplicates before HTTP.
    const response = await fetch("http://127.0.0.1:18093/v1/preview/A/pp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rejected[2],
    });
    assert.equal(response.status, 400);
    const external = args("B");
    external[2] = external[2].replace("synthetic", "external");
    await assert.rejects(
      receiveViaHub(...external),
      /Hub requires synthetic assets/,
    );
  } finally {
    clearTimeout(timeout);
    jar.kill();
    await exit;
  }
  await assert.rejects(receiveViaHub(...args("B")));
});

test("reject a valid but unrelated mapping", async () => {
  const server = createServer((_, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(fixture("B", "expected"));
  });
  server.listen(18093, "127.0.0.1");
  await once(server, "listening");
  try {
    await assert.rejects(receiveViaHub(...args("A")), /Hub contract mismatch/);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  }
});
