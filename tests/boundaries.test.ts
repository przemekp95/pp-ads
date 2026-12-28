import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path/posix";
import test from "node:test";
import ts from "typescript";

function violations(file: string, source: string): string[] {
  return ts
    .preProcessFile(source, true, true)
    .importedFiles.map(({ fileName }) => fileName)
    .filter(
      (specifier) => specifier.startsWith(".") || path.isAbsolute(specifier),
    )
    .filter(
      (specifier) =>
        !allowed(file, path.join(path.dirname(file), specifier)) ||
        path.isAbsolute(specifier),
    );
}

function allowed(file: string, target: string): boolean {
  if (target.startsWith("packages/contracts/")) return true;
  if (file === "apps/api/main.ts")
    return (
      target === "apps/api/ads/index.js" ||
      target === "apps/api/media/module.js" ||
      target === "apps/api/stream/index.js"
    );
  for (const module of [
    "apps/api/c1/",
    "apps/api/ads/",
    "apps/api/media/",
    "apps/api/stream/",
    "apps/admin/stream/",
  ]) {
    if (file.startsWith(module)) return target.startsWith(module);
  }
  if (file.startsWith("apps/admin/")) {
    return target === "apps/admin/stream" ||
      target.startsWith("apps/admin/stream/")
      ? target === "apps/admin/stream/index.js"
      : target.startsWith("apps/admin/");
  }
  return false;
}

test("cross-module imports cannot bypass public entry points", () => {
  for (const [file, source, target] of [
    ["apps/api/main.ts", 'import "./c1/company.js"', "./c1/company.js"],
    ["apps/api/c1/order.ts", 'import "../ads/db.js"', "../ads/db.js"],
    ["apps/api/media/exchange.ts", 'import "../ads/db.js"', "../ads/db.js"],
    ["apps/api/main.ts", 'import "./ads/db.js"', "./ads/db.js"],
    ["apps/admin/main.tsx", 'import "./stream"', "./stream"],
    [
      "apps/api/ads/a.ts",
      'export * from "./nested/../../stream/index.js"',
      "./nested/../../stream/index.js",
    ],
    [
      "apps/api/stream/a.ts",
      'async function load(){await import("../ads/db.js")}',
      "../ads/db.js",
    ],
    [
      "apps/admin/main.tsx",
      'import type {X} from "../api/ads/index.js"',
      "../api/ads/index.js",
    ],
    [
      "apps/admin/main.tsx",
      'import "./stream/Player.js"',
      "./stream/Player.js",
    ],
    ["apps/admin/stream/Player.tsx", 'import "../Report.js"', "../Report.js"],
    [
      "packages/contracts/data.ts",
      'export type {X} from "../../apps/api/main.js"',
      "../../apps/api/main.js",
    ],
  ])
    assert.deepEqual(violations(file, source), [target], file);
});

test("modules may use their own files, public composition imports and shared contracts", () => {
  for (const [file, source] of [
    ["apps/api/media/exchange.ts", 'import "./index.js"'],
    ["apps/api/main.ts", 'import "./ads/index.js"; import "./stream/index.js"'],
    ["apps/api/c1/quotes.ts", 'import "./company.js"'],
    ["apps/api/ads/a.ts", 'import "./db.js"; import "node:path"'],
    ["apps/api/stream/a.ts", 'import "../../../packages/contracts/data.js"'],
    ["apps/admin/main.tsx", 'import "./stream/index.js"; import "./style.css"'],
    [
      "apps/admin/stream/Player.tsx",
      'import "./play.js"; import "../../../packages/contracts/data.js"',
    ],
    ["packages/contracts/data.ts", 'export * from "./shared.js"'],
  ])
    assert.deepEqual(violations(file, source), [], file);
});

test("application sources respect module boundaries", () => {
  const files = ts.sys.readDirectory(
    ".",
    [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
    undefined,
    ["apps/**/*", "packages/contracts/**/*"],
  );
  assert.ok(files.length);
  assert.deepEqual(
    files.flatMap((file) =>
      violations(file, readFileSync(file, "utf8")).map((target) => ({
        file,
        target,
      })),
    ),
    [],
  );
});
