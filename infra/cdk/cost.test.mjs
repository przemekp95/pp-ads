import "./no-network.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sensitivity } from "./cost.mjs";

function fixture() {
  const profile = () =>
    Object.fromEntries(
      ["eu-central-1", "eu-west-1", "shared"].map((region) => [
        region,
        Object.fromEntries(
          [
            "fargate",
            "rds",
            "mediaLive",
            "mediaPackage",
            "cloudFront",
            "requests",
            "interRegion",
            "ssai",
            "support",
            "other",
          ].map((key) => [key, { fixed: 0, traffic: 0 }]),
        ),
      ]),
    );
  const normal = profile(),
    failover = profile();
  normal["eu-central-1"].rds.fixed = 100;
  normal["eu-west-1"].interRegion.traffic = 3;
  normal.shared.cloudFront.traffic = 6;
  failover["eu-central-1"].rds.fixed = 100;
  failover["eu-west-1"].fargate.traffic = 20;
  return { currency: "USD", source: "unit test only", normal, failover };
}
test("fixed costs persist and shared traffic is counted once, including half cents", () => {
  const rows = sensitivity(fixture());
  assert.deepEqual(
    rows.map((r) => [r.mode, r.scale, r.totalUsd]),
    [
      ["normal", 0.5, "1.045"],
      ["normal", 1, "1.090"],
      ["normal", 3, "1.270"],
      ["failover", 0.5, "1.100"],
      ["failover", 1, "1.200"],
      ["failover", 3, "1.600"],
    ],
  );
  assert.deepEqual(rows[0].byScopeUsd, {
    "eu-central-1": "1.000",
    "eu-west-1": "0.015",
    shared: "0.030",
  });
});
test("no missing rates, extra keys, implicit FX or rounded unsafe inputs", () => {
  for (const change of [
    (x) => delete x.normal.shared.support,
    (x) => delete x.failover["eu-west-1"],
    (x) => (x.currency = "PLN"),
    (x) => (x.source = " "),
    (x) => (x.normal.other = {}),
    ...[null, 1.1, -1, 2 ** 53, "2"].map(
      (n) => (x) => (x.normal.shared.requests.traffic = n),
    ),
  ]) {
    const x = fixture();
    change(x);
    assert.throws(() => sensitivity(x));
  }
});

test("blank worksheet cannot be mistaken for a zero quotation", async () => {
  const { worksheet } = await import("./cost.mjs");
  const input = worksheet();
  input.source = "unit";
  assert.throws(() => sensitivity(input), /integer USD cents/);
  for (const mode of ["normal", "failover"])
    for (const scope of Object.values(input[mode]))
      for (const line of Object.values(scope))
        Object.assign(line, { fixed: 1, traffic: 1 });
  assert.equal(sensitivity(input)[1].totalUsd, "0.600");
});
