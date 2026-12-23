import assert from "node:assert/strict";
const origin = "http://127.0.0.1:4317";
async function post(path, data = {}) {
  const response = await fetch(`${origin}/api/${path}`, {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.ok(response.ok, path);
  return response.json();
}
await post("reset");
await post("campaign", { budget: 20000, cpm: 2000, cap: 1 });
const responses = await Promise.all(
  Array.from({ length: 20 }, (_, i) =>
    post("decision", { viewer: i % 2 ? "A" : "B" }),
  ),
);
const winners = responses.filter((r) => r.xml);
assert.equal(winners.length, 1);
const path = winners[0].xml.match(/<Impression>.*\/api\/([^<]+)/)[1];
const results = await Promise.all(Array.from({ length: 20 }, () => post(path)));
assert.equal(results.filter((r) => !r.duplicate).length, 1);
const report = await (await fetch(`${origin}/api/report`)).json();
assert.deepEqual(report, { count: 1, spent: 20000, reserved: 0, retries: 19 });
console.log("20 simultaneous decisions, 20 callbacks", report);
await post("reset");
