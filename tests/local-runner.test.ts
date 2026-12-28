import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
test("Actions uses only the dedicated local VM and no remote cache", () => {
  const files = [".github/workflows", ".github/actions"].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.ya?ml$/.test(f))
      .map((f) => dir + "/" + f),
  );
  let jobs = 0;
  for (const file of files) {
    const yaml = readFileSync(file, "utf8");
    for (const match of yaml.matchAll(/^\s*runs-on:\s*(.+)$/gm)) {
      assert.equal(match[1], "[self-hosted, linux, x64, pp-ads-ness]", file);
      jobs++;
    }
    assert.doesNotMatch(
      yaml,
      /actions\/(?:cache|upload-artifact)@|cache: npm/,
      file,
    );
    if (yaml.includes("actions/setup-node@"))
      assert.match(yaml, /package-manager-cache: false/);
  }
  assert.equal(jobs, 3);
});

test("every VM job is restricted to this private repository and owner", () => {
  const trusted = [
    "github.event.repository.id == 1508699508",
    "github.event.repository.owner.id == 33417144",
    "github.event.repository.private == true",
    "github.actor_id == '33417144'",
    "github.triggering_actor == github.actor",
  ];
  const branch = [
    "((github.event_name == 'push' && github.ref == 'refs/heads/main') ||",
    "(github.event_name == 'pull_request' && github.base_ref == 'main' &&",
    "github.event.pull_request.head.repo.id == github.event.repository.id &&",
    "github.event.pull_request.user.id == 33417144))",
  ].join(" ");
  const timing = [
    "github.event_name == 'workflow_run'",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'main'",
    "github.event.workflow_run.head_repository.id == github.event.repository.id",
    "github.event.workflow_run.actor.id == 33417144",
    "github.event.workflow_run.triggering_actor.id == 33417144",
  ].join(" && ");
  for (const [file, condition] of Object.entries({
    "ci.yml": branch,
    "ci-impact.yml": branch,
    "pr-main-timing.yml": timing,
  })) {
    const source = readFileSync(".github/workflows/" + file, "utf8");
    const guard = source.match(/^    if: >-\n((?:      .+\n)+)    runs-on:/m);
    assert.equal(
      guard?.[1].trim().replace(/\s+/g, " "),
      [...trusted, condition].join(" && "),
      file,
    );
    assert.equal(source.match(/^    runs-on:/gm)?.length, 1);
    assert.doesNotMatch(source, /pull_request_target/);
    assert.match(source, /persist-credentials: false/);
  }
});
