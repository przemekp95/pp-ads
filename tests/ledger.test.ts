import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException } from "@nestjs/common";
import * as reservations from "../apps/api/ads/reservations.js";
test("finalization retries replay one outcome, conflicting events never undo it", () => {
  for (const target of ["spent", "released"] as const) {
    assert.equal(reservations.finalizeHold("held", target, 100, 99), "apply");
    assert.equal(
      reservations.finalizeHold(target, target, 100, 99),
      "duplicate",
    );
    assert.throws(
      () =>
        reservations.finalizeHold(
          target,
          target === "spent" ? "released" : "spent",
          100,
          99,
        ),
      ConflictException,
    );
    assert.throws(
      () => reservations.finalizeHold("held", target, 100, 100),
      ConflictException,
    );
  }
});

import { Decisions } from "../apps/api/ads/decisions.js";
import { ForbiddenException } from "@nestjs/common";
import type { Signed } from "../packages/contracts/break.js";
for (const name of ["confirm", "release", "report"] as const) {
  test(`${name} denies malformed receipts before DB lookup`, async () => {
    const controller = new Decisions();
    await assert.rejects(
      async () => controller[name]({} as Signed),
      ForbiddenException,
    );
  });
}

import { startExpiry } from "../apps/api/ads/expiry.js";
test("expiry shutdown waits for the current batch", async () => {
  let resolve!: () => void;
  const active = new Promise<void>((r) => {
    resolve = r;
  });
  const stop = startExpiry(() => active);
  const stopped = stop();
  assert.ok(stopped instanceof Promise);
  let done = false;
  void stopped.then(() => {
    done = true;
  });
  await Promise.resolve();
  assert.equal(done, false);
  resolve();
  await stopped;
});
