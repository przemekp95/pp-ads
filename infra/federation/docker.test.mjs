import test from "node:test";
import assert from "node:assert/strict";
import { localDocker } from "./docker.mjs";
test("reject remote active context despite local host override", () => {
  assert.throws(
    () =>
      localDocker(
        {
          DOCKER_CONTEXT: "remote",
          DOCKER_HOST: "unix:///var/run/docker.sock",
        },
        () => "ssh://example.invalid",
      ),
    /local Docker/,
  );
});
test("pin inspected Unix socket even if context changes", () => {
  const calls = [];
  const run = localDocker(
    { DOCKER_CONTEXT: "chosen", DOCKER_HOST: "unix:///other" },
    (command, args, options) => {
      calls.push({ command, args, options });
      return "unix:///var/run/docker.sock";
    },
  );
  run(["ps"]);
  run(["version"]);
  assert.equal(calls.length, 3);
  for (const call of calls.slice(1)) {
    assert.deepEqual(call.args.slice(0, 2), [
      "--host",
      "unix:///var/run/docker.sock",
    ]);
    assert.equal(call.options.env.DOCKER_CONTEXT, undefined);
    assert.equal(call.options.env.DOCKER_HOST, undefined);
  }
});

test("Oracle seed streams between containers on the same local socket", () => {
  const calls = [];
  const run = localDocker(
    { DOCKER_HOST: "unix:///tmp/test.sock" },
    (...args) => {
      calls.push(args);
      return "";
    },
  );
  run.seedOracle("image", "id");
  const [cmd, args] = calls[0];
  assert.equal(cmd, "bash");
  assert.ok(args.includes("pipefail"));
  assert.deepEqual(args.slice(-3), ["unix:///tmp/test.sock", "image", "id"]);
  assert.match(args[3], /--read-only/);
  assert.match(args[3], /--network none/);
  assert.match(args[3], /exec -i/);
});

test("size Oracle tmpfs for the 12 GiB CI guest and refuse insufficient RAM", async () => {
  const { oracleMemory } = await import("./oracle.mjs");
  const gib = 1024 ** 2;
  assert.deepEqual(oracleMemory(40 * gib), { data: 24, memory: 29 });
  assert.deepEqual(oracleMemory(10 * gib), { data: 6, memory: 9 });
  assert.throws(() => oracleMemory(5 * gib), /available/);
  assert.throws(() => oracleMemory(NaN), /available/);
});
