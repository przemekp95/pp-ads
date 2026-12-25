import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("guard reads only indexed columns and retains null-safe SQL predicates", () => {
  const source = readFileSync("apps/api/ads/ledger-integrity.ts", "utf8");
  assert.match(source, /ad_hold_verify on ad_hold\(occurrence,state,micros\)/i);
  assert.match(source, /index\(h ad_hold_verify\)/i);
  assert.match(
    source,
    /when no_data_found then raise_application_error\(-20062/,
  );
});
test("test index reserves concurrent transaction slots", () => {
  const source = readFileSync("apps/api/ads/ledger-integrity.ts", "utf8");
  assert.match(
    source,
    /ad_hold_verify on ad_hold\(occurrence,state,micros\) initrans 16 pctfree 20/i,
  );
});
test("hold guard can validate immutable outcome without reading the hot choice block", () => {
  const source = readFileSync("apps/api/ads/ledger-integrity.ts", "utf8");
  assert.match(
    source,
    /ad_choice_verify on ad_choice\(occurrence,pre_ledger,outcome\)/i,
  );
  assert.match(source, /index\(a ad_choice_verify\)/i);
});
