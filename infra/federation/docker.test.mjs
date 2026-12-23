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
