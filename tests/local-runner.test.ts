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
  assert.ok(jobs >= 3);
});
