import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { sign, verify } from "../packages/contracts/sign.js";
import type { BreakContext } from "../packages/contracts/break.js";
const key = randomBytes(32).toString("hex");
const now = Date.now();
const ctx: BreakContext = {
  session: randomUUID(),
  occurrence: randomUUID(),
  publisher: "PP Stream",
  content: "orbita",
  category: "science",
  placement: "pre-roll",
  rights: true,
  scope: "session",
  codecs: ["vp9"],
  maxSeconds: 10,
  expires: now + 60000,
};
test("context signature binds every claim and rejects missing key, expired and foreign issuer", () => {
  const signed = sign(ctx, key);
  assert.deepEqual(verify(signed, key, now), ctx);
  for (const field of Object.keys(ctx))
    assert.throws(() =>
      verify({ ...signed, context: { ...ctx, [field]: null } }, key, now),
    );
  assert.throws(() =>
    verify(sign({ ...ctx, publisher: "other" }, key), key, now),
  );
  assert.throws(() => verify(signed, key, ctx.expires));
  assert.throws(() => verify(signed, undefined, now));
  assert.throws(() =>
    verify({ ...signed, signature: "00".repeat(32) }, key, now),
  );
  assert.throws(() =>
    verify(
      { ...signed, context: { ...ctx, other: 1 } as BreakContext },
      key,
      now,
    ),
  );
});
test("signed SSAI duration binds placement, earlier breaks and first frame", () => {
  for (const [placement, offsets] of Object.entries({
    "pre-roll": [0],
    "mid-roll": [6, 16],
    "post-roll": [12, 22, 32],
  })) {
    for (const offset of offsets) {
      const c: BreakContext = {
        ...ctx,
        placement,
        evidence: "ssai",
        ssaiStart: now,
        ssaiOffset: offset,
        expires: now + 120000 + offset * 1000,
      };
      const s = sign(c, key);
      assert.deepEqual(verify(s, key, now), c);
      for (const patch of [
        { expires: c.expires + 1 },
        { ssaiOffset: offset + 1 },
        { ssaiStart: now + 1 },
        { evidence: "csai" as const },
        { evidence: undefined },
      ])
        assert.throws(() => verify(sign({ ...c, ...patch }, key), key, now));
      assert.throws(() => verify({ ...s, context: { ...ctx } }, key, now));
    }
  }
  const c = { ...ctx, evidence: "csai" as const };
  assert.deepEqual(verify(sign(c, key), key, now), c);
  assert.throws(() => verify({ ...sign(c, key), context: ctx }, key, now));
});
