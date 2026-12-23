import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const steps = ["./.codex/check-toolchain npm", "npm ci", "./.codex/verify"];
for (const file of ["Jenkinsfile", ".gitlab-ci.yml"]) {
  test(`${file} runs the repository gate and propagates failures`, (t) => {
    const source = readFileSync(file, "utf8");
    const command =
      file === "Jenkinsfile"
        ? source.match(/^\s*sh '(\.\/[^']+)'$/m)?.[1]
        : source.match(/^\s*- '([^']+)'$/m)?.[1];
    assert.equal(command, steps.join(" && "));
    assert.doesNotMatch(
      source,
      /allow_failure:\s*true|catchError|returnStatus|warnError|\|\|/,
    );
    const dir = mkdtempSync(join(tmpdir(), "pp-ci-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, ".codex"));
    for (const name of ["npm", ".codex/check-toolchain", ".codex/verify"])
      writeFileSync(
        join(dir, name),
        `#!/bin/sh
echo "${name} $*"
if [ "$FAIL" = "${name}" ]; then exit 19; fi
`,
        { mode: 0o700 },
      );
    for (const fail of ["", ".codex/check-toolchain", "npm", ".codex/verify"]) {
      const run: SpawnSyncReturns<string> = spawnSync(
        "/bin/sh",
        ["-c", command],
        {
          cwd: dir,
          env: { PATH: dir, FAIL: fail },
          encoding: "utf8",
        },
      );
      assert.equal(run.status, fail ? 19 : 0);
      assert.equal(
        run.stdout.includes(".codex/verify"),
        !fail || fail === ".codex/verify",
      );
    }
  });
}
