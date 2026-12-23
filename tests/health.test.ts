import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("Oracle is private and persistent", () => {
  const config = readFileSync("compose.yaml", "utf8");
  assert.match(config, /127\.0\.0\.1:15317:1521/);
  assert.match(config, /data:\/opt\/oracle\/oradata/);
});
