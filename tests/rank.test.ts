import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { rank, type Candidate } from "../apps/api/ads/rank.js";
import type { BreakContext } from "../packages/contracts/break.js";
import type { House } from "../packages/contracts/house.js";

const target = {
  publisher: "PP Stream",
  category: "science",
  placement: "pre-roll",
  content: "orbita",
};
const context: BreakContext = {
  ...target,
  session: "s",
  occurrence: "o",
  rights: true,
  scope: "session",
  expires: 3000,
  maxSeconds: 10,
  codecs: ["vp9"],
};
const house: House = {
  ...target,
  name: "PP",
  id: "campaign-one",
  version: 4,
  status: "running",
  author: "author",
  actor: "author",
  updated: new Date(0).toISOString(),
  spot: "spot-one",
  start: new Date(1000).toISOString(),
  end: new Date(2000).toISOString(),
  priority: 3,
  cpm: 100,
  budget: 10000,
  daily: 5000,
  pace: "fast",
  cap: 2,
  url: "https://pp.example/",
};
const candidate: Candidate = {
  house,
  spent: 9000,
  dailySpent: 4000,
  contacts: 1,
};
const fill = { fill: true, campaign: house.id, version: 4, spot: house.spot };
test("includes start, last available contact and exact remaining impression cost", () => {
  assert.deepEqual(rank(context, [candidate], 1000).result, fill);
});
function reject(c = context, a = candidate, now = 1500) {
  const out = rank(c, [a], now);
  assert.deepEqual(out.result, { fill: false });
  assert.ok(out.reason && !out.reason.includes(house.id));
}
test("rejects expired, unlicensed, incompatible and unscoped breaks", () => {
  for (const patch of [
    { expires: 1500 },
    { rights: false },
    { scope: "none" as const },
    { session: "" },
    { maxSeconds: 9 },
    { codecs: ["av1"] },
  ])
    reject({ ...context, ...patch });
  reject(
    { ...context, publisher: "other" },
    { ...candidate, house: { ...house, publisher: "other" } },
  );
});
test("rejects non-running, absent spot, invalid times and mismatched targets", () => {
  for (const status of ["paused", "draft", "approved", "ended"] as const)
    reject(context, { ...candidate, house: { ...house, status } });
  for (const patch of [
    { spot: null },
    { publisher: "other" },
    { placement: "mid-roll" },
    { content: "other" },
    { category: "other" },
  ])
    reject(context, { ...candidate, house: { ...house, ...patch } });
  reject(context, candidate, 999);
  reject(context, candidate, 2000);
});
test("checks total, daily and session limits separately", () => {
  for (const patch of [{ spent: 9001 }, { dailySpent: 4001 }, { contacts: 2 }])
    reject(context, { ...candidate, ...patch });
});
test("even delivery rejects an advance and reanchors on resume", () => {
  const even = { ...candidate, house: { ...house, pace: "even" as const } };
  reject(context, even, 1500);
  assert.deepEqual(
    rank(
      context,
      [{ ...even, resumedAtMs: 1499, spentAtResumeMicros: 9000 }],
      1500,
    ).result,
    fill,
  );
});
const other = { ...candidate, house: { ...house, id: "campaign-two" } };
test("priority precedes absolute pacing deficit and skips exhausted campaigns", () => {
  for (const loser of [
    { ...other, spent: 4000, house: { ...other.house, priority: 2 } },
    {
      ...other,
      house: { ...other.house, budget: 12000, pace: "even" as const },
      spent: 10001,
    },
    { ...other, house: { ...other.house, priority: 100 }, contacts: 2 },
  ])
    assert.deepEqual(rank(context, [loser, candidate], 1800).result, fill);
  assert.deepEqual(
    rank(
      context,
      [
        { ...other, spent: 6000, house: { ...other.house, pace: "even" } },
        { ...candidate, house: { ...house, pace: "fast" } },
      ],
      1500,
    ).result,
    fill,
  );
});
test("ties are stable per occurrence regardless of storage order", () => {
  const winners = new Set();
  for (let i = 0; i < 32; i++) {
    const c = { ...context, occurrence: String(i) };
    const a = rank(c, [candidate, other], 1500);
    assert.deepEqual(rank(c, [other, candidate], 1500), a);
    assert.ok(a.result.fill);
    winners.add(a.result.campaign);
  }
  assert.equal(winners.size, 2);
});
test("internal rejection reasons isolate one eligibility condition", () => {
  for (const [patch, why] of [
    [{ category: "news" }, "category"],
    [{ placement: "mid-roll" }, "placement"],
  ] as const) {
    assert.equal(rank({ ...context, ...patch }, [candidate], 1500).reason, why);
  }
  assert.equal(rank(context, [candidate], 999).reason, "window");
  assert.equal(
    rank(context, [{ ...candidate, spent: 9001 }], 1500).reason,
    "budget",
  );
  assert.equal(
    rank(context, [{ ...candidate, contacts: 2 }], 1500).reason,
    "cap",
  );
  assert.equal(
    rank(context, [{ ...candidate, dailySpent: 4001 }], 1500).reason,
    "daily",
  );
});

for (const size of [1, 10, 100, 500]) {
  test(`rank keeps a linear priority-read budget for ${size} tied campaigns`, () => {
    let reads = 0;
    const rows = Array.from({ length: size }, (_, i) => ({
      ...candidate,
      house: {
        ...house,
        id: `campaign-${i}`,
        get priority() {
          reads++;
          return house.priority;
        },
      },
    }));
    const digest = (id: string) =>
      createHash("sha256")
        .update(context.occurrence + id)
        .digest("hex");
    const winner = rows.reduce((best, row) =>
      digest(row.house.id) < digest(best.house.id) ? row : best,
    );
    for (const input of [rows, [...rows].reverse()]) {
      reads = 0;
      const { result } = rank(context, input, 1500);
      assert.deepEqual(result, { ...fill, campaign: winner.house.id });
      // One comparison with the running winner, two priority reads per pair.
      assert.ok(
        reads <= 2 * (size - 1),
        `${reads} priority reads for ${size} rows`,
      );
    }
  });
}

test("do not compute tie breakers for lower priority campaigns", () => {
  let loserReads = 0;
  const loser = {
    ...candidate,
    house: {
      ...house,
      priority: 1,
      get id() {
        loserReads++;
        return "loser";
      },
    },
  };
  assert.deepEqual(rank(context, [candidate, loser], 1500).result, fill);
  assert.equal(loserReads, 0);
});

for (const [start, end, hours] of [
  ["2026-03-28T23:00Z", "2026-03-29T22:00Z", 23],
  ["2026-10-24T22:00Z", "2026-10-25T23:00Z", 25],
] as const)
  test(`even rank across a ${hours}h Warsaw day with a three-hour pause`, (t) => {
    const hour = 3600000;
    const origin = Date.parse(start);
    const cost = 1000;
    const spots = hours * 10;
    const budget = spots * cost;
    const campaign: Candidate["house"] = {
      ...house,
      start,
      end,
      pace: "even",
      budget,
      daily: budget,
    };
    // 40 spots before the pause, then spread the remainder over 16 or 18 hours.
    const rate = (spots - 40) / (hours - 7);
    let delivered = 0;
    const hourly = [];
    for (let h = 0; h < hours; h++) {
      const before = delivered;
      const paused = h >= 4 && h < 7;
      const expected = h < 4 ? 10 : paused ? 0 : rate;
      for (let minute = 0; minute < 60; minute++) {
        const now = origin + h * hour + minute * 60000;
        const spent = delivered * cost;
        const choice = rank(
          {
            ...context,
            expires: now + 60000,
            occurrence: String(now),
            session: String(now),
          },
          [
            {
              house: { ...campaign, status: paused ? "paused" : "running" },
              contacts: 0,
              spent,
              dailySpent: spent,
              ...(h >= 7
                ? {
                    resumedAtMs: origin + 7 * hour,
                    spentAtResumeMicros: 40 * cost,
                  }
                : {}),
            },
          ],
          now,
        );
        if (choice.result.fill) delivered++;
        const plan =
          h < 4
            ? 10 * (h + minute / 60)
            : paused
              ? 40
              : 40 + rate * (h - 7 + minute / 60);
        assert.ok(
          delivered <= spots && delivered - plan <= Math.max(1, spots / 100),
        );
        if (paused) assert.equal(delivered, 40);
        if (h === 7 && minute === 1) assert.equal(delivered, 41);
      }
      hourly.push(delivered - before);
      assert.ok(
        Math.abs(delivered - before - expected) <= Math.max(1, expected * 0.05),
      );
    }
    assert.equal(delivered, spots);
    t.diagnostic(`Delivered per UTC hour: ${hourly.join(", ")}`);
  });
test("SSAI requires campaign coverage through reservation expiry", () => {
  const pick = (end: number) =>
    rank(
      {
        ...context,
        evidence: "ssai",
        ssaiStart: 1000,
        ssaiOffset: 0,
        expires: 121000,
      },
      [
        {
          house: { ...house, end: new Date(end).toISOString() },
          spent: 0,
          dailySpent: 0,
          contacts: 0,
        },
      ],
      1100,
    ).result.fill;
  assert.equal(pick(120999), false);
  assert.equal(pick(121000), true);
});
