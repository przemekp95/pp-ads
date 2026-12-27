import assert from "node:assert/strict";
import test from "node:test";
import { pacing } from "../apps/api/ads/pacing.js";

const base = {
  startMs: 0,
  endMs: 1000,
  nowMs: 800,
  budgetMicros: 10000,
  spentMicros: 1000,
  costMicros: 10,
};

test("resume resets the slope, one immediate spot only", () => {
  const resumed = { ...base, resumedAtMs: 800, spentAtResumeMicros: 1000 };
  assert.equal(pacing(resumed).targetMicros, 1000);
  assert.equal(pacing(resumed).allowed, true);
  assert.equal(pacing({ ...resumed, spentMicros: 1010 }).allowed, false);
  assert.equal(pacing({ ...resumed, nowMs: 900 }).targetMicros, 5500);
  assert.equal(pacing({ ...resumed, nowMs: 799 }).allowed, false);
});

test("hard limits, partial units, exact arithmetic and end exclusion", () => {
  assert.equal(pacing({ ...base, nowMs: 1000 }).allowed, false);
  assert.equal(
    pacing({ ...base, nowMs: 999, spentMicros: 9991 }).allowed,
    false,
  );
  assert.equal(
    pacing({ ...base, budgetMicros: Number.MAX_SAFE_INTEGER }).targetMicros,
    7205759403792792,
  );
  assert.throws(() => pacing({ ...base, costMicros: 0.1 }), RangeError);
  assert.throws(() => pacing({ ...base, resumedAtMs: 800 }), RangeError);
});

test("low traffic forecasts the shortfall", () => {
  const result = pacing(base);
  assert.equal(result.forecastMicros, 1250);
  assert.equal(result.underdelivery, true);
  assert.equal(pacing({ ...base, spentMicros: 8000 }).underdelivery, false);
});

for (const [start, end, hours] of [
  ["2026-03-29T00:00+01:00", "2026-03-30T00:00+02:00", 23],
  ["2026-10-25T00:00+02:00", "2026-10-26T00:00+01:00", 25],
] as const)
  test(`Warsaw ${hours}h, seeded uniform surplus`, () => {
    const startMs = Date.parse(start),
      endMs = Date.parse(end);
    const day = new Intl.DateTimeFormat("pl", {
      timeZone: "Europe/Warsaw",
      day: "numeric",
    });
    assert.equal(day.format(startMs), day.format(endMs - 1));
    assert.notEqual(day.format(startMs), day.format(startMs - 1));
    assert.notEqual(day.format(startMs), day.format(endMs));
    const costMicros = 20000,
      budgetMicros = hours * 100 * costMicros;
    let seed = 13,
      spentMicros = 0;
    for (let h = 0; h < hours; h++) {
      const previous = spentMicros;
      for (let i = 0; i < 600; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const elapsed = h * 3600000 + i * 6000 + (seed % 6000);
        const r = pacing({
          startMs,
          endMs,
          nowMs: startMs + elapsed,
          budgetMicros,
          spentMicros,
          costMicros,
        });
        if (r.allowed) spentMicros += costMicros;
        assert.ok(spentMicros <= budgetMicros);
        assert.ok(
          spentMicros - (budgetMicros * elapsed) / (endMs - startMs) <=
            Math.max(costMicros, budgetMicros / 100),
        );
      }
      assert.ok(Math.abs((spentMicros - previous) / costMicros - 100) <= 5);
    }
    assert.equal(spentMicros, budgetMicros);
  });

test("shortage chart, one opportunity per 20ms", () => {
  let spentMicros = 0;
  const curve = [];
  for (let nowMs = 0; nowMs <= 1000; nowMs += 20) {
    const r = pacing({ ...base, nowMs, spentMicros, costMicros: 100 });
    if (nowMs % 200 === 0)
      curve.push([
        r.targetMicros,
        spentMicros,
        r.forecastMicros,
        r.underdelivery,
      ]);
    if (r.allowed) spentMicros += 100;
  }
  assert.deepEqual(curve, [
    [0, 0, 10000, false],
    [2000, 1000, 5000, true],
    [4000, 2000, 5000, true],
    [6000, 3000, 5000, true],
    [8000, 4000, 5000, true],
    [10000, 5000, 5000, true],
  ]);
});

test("expired holds cannot mask underdelivery after resume", () => {
  const snapshot = {
    ...base,
    resumedAtMs: 600,
    spentAtResumeMicros: 10000,
  };
  const expired = pacing(snapshot);
  assert.equal(expired.forecastMicros, 1000);
  assert.equal(expired.underdelivery, true);
  assert.equal(
    pacing({ ...snapshot, spentMicros: 10000 }).underdelivery,
    false,
  );
});
