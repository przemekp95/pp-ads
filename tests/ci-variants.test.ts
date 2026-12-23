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

for (const file of ["Jenkinsfile", ".gitlab-ci.yml"]) {
  test(`${file} runs the repository gate and propagates failures`, (t) => {
    const source = readFileSync(file, "utf8");
    const command =
      file === "Jenkinsfile"
        ? source.match(/^\s*sh '(sh infra[^']+)'$/m)?.[1]
        : source.match(/^\s*- '([^']+)'$/m)?.[1];
    assert.equal(command, "sh infra/ci/verify.sh");
    assert.doesNotMatch(
      source,
      /allow_failure:\s*true|catchError|returnStatus|warnError|\|\|/,
    );
    const dir = mkdtempSync(join(tmpdir(), "pp-ci-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, ".codex"));
    mkdirSync(join(dir, "infra/ci"), { recursive: true });
    writeFileSync(
      join(dir, "infra/ci/verify.sh"),
      readFileSync("infra/ci/verify.sh"),
    );
    writeFileSync(join(dir, "git"), "#!/bin/sh\necho 123abc\n", {
      mode: 0o700,
    });
    writeFileSync(join(dir, "node"), "#!/bin/sh\necho v24\n", { mode: 0o700 });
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
          env: { PATH: dir + ":/usr/bin:/bin", FAIL: fail },
          encoding: "utf8",
        },
      );
      assert.equal(run.status, fail ? 19 : 0);
      const summary = readFileSync(join(dir, "ci-report.txt"), "utf8");
      assert.match(summary, /sha=123abc/);
      assert.ok(summary.includes("exit=" + run.status));
      assert.ok(
        summary.includes(
          "step=" +
            (fail === ".codex/check-toolchain"
              ? "toolchain"
              : fail === "npm"
                ? "install"
                : "verify"),
        ),
      );
      assert.equal(
        run.stdout.includes(".codex/verify"),
        !fail || fail === ".codex/verify",
      );
    }
  });
}

test("both variants archive the same gate summary even on failure", () => {
  const jenkins = readFileSync("Jenkinsfile", "utf8");
  const gitlab = readFileSync(".gitlab-ci.yml", "utf8");
  assert.match(
    jenkins,
    /post\s*\{\s*always\s*\{\s*archiveArtifacts artifacts: 'ci-report.txt'/,
  );
  assert.match(gitlab, /artifacts:\s*when: always\s*paths: \[ci-report.txt\]/);
  for (const pipeline of [jenkins, gitlab])
    assert.match(pipeline, /sh infra\/ci\/verify.sh/);
});
