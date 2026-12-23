import test from "node:test";
import assert from "node:assert/strict";
import { businessDay } from "../apps/api/ads/reservations.js";
import { periodGrosz, quote } from "../apps/api/ads/quote.js";
test("Warsaw day and half up rounding only after aggregation", () => {
  assert.equal(businessDay(Date.parse("2026-03-29T22:00Z")), "2026-03-30");
  assert.equal(businessDay(Date.parse("2026-10-25T22:59Z")), "2026-10-25");
  assert.equal(periodGrosz([2490, 2500]), 0);
  assert.equal(periodGrosz([2500, 2500]), 1);
  assert.throws(() => periodGrosz([-1]));
});
test("seed 120013, one million local attempts with expiries and rolling session limits", () => {
  let seed = 120013;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const day = 86400000;
  let accepted = 0;
  for (let series = 0; series < 100; series++) {
    const budget = 10000000,
      daily = 4000000;
    let spent = 0,
      used = 0,
      now = 0;
    const contacts = new Map<number, number[]>();
    const reservations: { when: number; cost: number; id: number }[] = [];
    for (let i = 0; i < 10000; i++) {
      const last = now;
      now += rand() % 60000;
      if (Math.floor(last / day) !== Math.floor(now / day)) used = 0;
      while (reservations.length && reservations[0].when + 60000 <= now) {
        const r = reservations.shift();
        assert.ok(r);
        spent -= r.cost;
        if (Math.floor(r.when / day) === Math.floor(now / day)) used -= r.cost;
        contacts.set(
          r.id,
          (contacts.get(r.id) ?? []).filter((t) => t !== r.when),
        );
      }
      const id = rand() % 256;
      const recent = (contacts.get(id) ?? []).filter((t) => now - t < day);
      const cpm = 100 + (rand() % 2000);
      const { cost } = quote(
        { budget, cap: 2, cpm, daily },
        spent,
        recent.length,
        used,
      );
      const allowed =
        recent.length < 2 &&
        spent + 10 * cpm <= budget &&
        used + 10 * cpm <= daily;
      assert.equal(cost !== undefined, allowed);
      if (cost === undefined) continue;
      accepted++;
      spent += cost;
      used += cost;
      recent.push(now);
      contacts.set(id, recent);
      if (rand() % 3 === 0) reservations.push({ when: now, cost, id });
      assert.ok(spent <= budget && used <= daily && recent.length <= 2);
    }
  }
  assert.ok(accepted > 10000);
});
