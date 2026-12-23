import test from "node:test";
import assert from "node:assert/strict";
import { quote } from "../apps/api/ads/quote.js";
const options = { budget: 40000, cpm: 2000, cap: 1 };
test("CPM in grosze converts to micro-PLN without floating rounding", () => {
  assert.deepEqual(quote(options, 20000, 0), { cost: 20000 });
  assert.deepEqual(quote({ ...options, cpm: 101 }, 0, 0), { cost: 1010 });
});
test("active reservations count against cap and remaining budget", () => {
  assert.deepEqual(quote(options, 20001, 0), { reason: "Brak budżetu" });
  assert.deepEqual(quote(options, 20000, 1), { reason: "Limit sesji" });
});
