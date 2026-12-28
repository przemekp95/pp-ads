import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
export const previous = "f3b8123bf34f4f609602586fd0c90d24d2e2a0a5";
export async function withPrevious(run) {
  mkdirSync(".local", { recursive: true });
  const dir = mkdtempSync(resolve(".local/previous-"));
  try {
    const tar = execFileSync(
      "git",
      [
        "archive",
        previous,
        "apps/api",
        "packages",
        "package.json",
        "package-lock.json",
        "tsconfig.json",
      ],
      { maxBuffer: 32 * 1024 * 1024 },
    );
    execFileSync("tar", ["-xf", "-", "-C", dir], { input: tar });
    assert.ok(
      readFileSync(dir + "/package-lock.json").equals(
        readFileSync("package-lock.json"),
      ),
      "historical dependency lock required",
    );
    execFileSync(resolve("node_modules/.bin/tsc"), ["-p", dir], {
      stdio: "inherit",
    });
    const ads = await import(dir + "/dist/apps/api/ads/index.js");
    const { createHttp } = await import(dir + "/dist/apps/api/main.js");
    assert.equal(typeof createHttp, "function");
    return await run(dir, ads);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main)
  await withPrevious(() => console.log("Previous Ads loaded", previous));
