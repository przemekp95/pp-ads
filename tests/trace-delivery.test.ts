import test from "node:test";
import assert from "node:assert/strict";
import {
  traceHeaders,
  traceDelivery,
} from "../packages/contracts/telemetry.js";
import { randomBytes } from "node:crypto";

test("100 queued jobs retain separate parents across timeout and retry", async (t) => {
  const rows: Record<string, string | number>[] = [];
  const proof = process.env.PP_PROOF;
  process.env.PP_PROOF = "1";
  t.after(() => {
    if (proof === undefined) delete process.env.PP_PROOF;
    else process.env.PP_PROOF = proof;
  });
  t.mock.method(console, "info", (line: string) => rows.push(JSON.parse(line)));
  await Promise.all(
    Array.from({ length: 100 }, async () => {
      const trace = randomBytes(16).toString("hex");
      const header = "00-" + trace + "-0123456789abcdef-01";
      for (const attempt of [1, 2]) {
        const status = attempt === 1 ? "timeout" : 200;
        const response = await traceDelivery(header, attempt, async () => {
          await new Promise((resolve) => setImmediate(resolve));
          assert.equal(traceHeaders()["X-Request-Id"], trace);
          return { result: status, private: "synthetic" };
        });
        assert.equal(response.result, status);
      }
      const spans = rows.filter((r) => r.trace === trace);
      assert.equal(spans.length, 4);
      assert.equal(new Set(spans.map((r) => r.span)).size, 4);
      for (const [i, result] of [
        [0, "timeout"],
        [2, 200],
      ] as const) {
        const job = spans[i + 1];
        assert.equal(job.parent, "0123456789abcdef");
        assert.equal(job.kind, "consumer");
        assert.equal(job.attempt, i / 2 + 1);
        assert.equal(job.status, result);
        assert.equal(spans[i].parent, job.span);
      }
    }),
  );
  assert.equal(rows.length, 400);
  assert.ok(!JSON.stringify(rows).includes("synthetic"));
});

test("failed diagnostic sink preserves delivery result and original failure", async (t) => {
  const proof = process.env.PP_PROOF;
  process.env.PP_PROOF = "1";
  t.after(() => {
    if (proof === undefined) delete process.env.PP_PROOF;
    else process.env.PP_PROOF = proof;
  });
  const sink = t.mock.method(console, "info", () => {
    throw Error("sink unavailable");
  });
  const header = "00-" + "a".repeat(32) + "-0123456789abcdef-01";
  const send = async () => ({ result: 200 });
  for (const invalid of [undefined, "bad", header.slice(0, -1) + "0"])
    await traceDelivery(invalid, 1, send);
  assert.equal(sink.mock.callCount(), 0);
  assert.deepEqual(
    await traceDelivery(header, 1, async () => {
      traceHeaders();
      return send();
    }),
    { result: 200 },
  );
  await assert.rejects(
    traceDelivery(header, 2, async () => {
      throw Error("interrupted");
    }),
    /interrupted/,
  );
  assert.equal(sink.mock.callCount(), 3);
});
