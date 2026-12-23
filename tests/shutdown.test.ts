import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createHttp } from "../apps/api/main.js";

const mode = process.argv[2];
if (mode === "ads" || mode === "stream") {
  const app = await createHttp(mode, { PP_PROFILE: "local", PP_BIND_POD: "1" });
  app
    .getHttpAdapter()
    .get("/slow", (_: IncomingMessage, res: ServerResponse) => {
      res.write("started");
      process.send?.("started");
      setTimeout(() => res.end(" finished"), 500);
    });
  await app.listen(0, "127.0.0.1");
  process.send?.(await app.getUrl());
} else {
  for (const service of ["ads", "stream"]) {
    test(
      service + " finishes an active HTTP response on SIGTERM",
      { timeout: 15000 },
      async (t) => {
        const child = fork(fileURLToPath(import.meta.url), [service], {
          execArgv: ["--import", "tsx"],
        });
        const exited = once(child, "exit");
        t.after(() => {
          if (child.exitCode === null && !child.signalCode)
            child.kill("SIGKILL");
        });
        const [address] = await once(child, "message");
        const started = once(child, "message");
        const response = fetch(address + "/slow").then((r) => r.text());
        const [message] = await started;
        assert.equal(message, "started");
        child.kill("SIGTERM");
        assert.equal(await response, "started finished");
        assert.deepEqual(await exited, [0, null]);
      },
    );
  }
}
