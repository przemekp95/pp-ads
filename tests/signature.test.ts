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
