import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { instrument } from "./timing.mjs";

test("only sampled trace headers produce timing pairs without request data", async (t) => {
  const lines = [];
  const stop = instrument((x) => lines.push(x));
  t.after(stop);
  const server = createServer((req, res) => {
    res.setHeader(
      "traceparent",
      req.headers.traceparent.replace("1234567890abcdef", "abcdef1234567890"),
    );
    res.end("secret");
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  for (const flag of ["00", "01"]) {
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/private",
      {
        headers: {
          traceparent: "00-" + "b".repeat(32) + "-1234567890abcdef-" + flag,
          authorization: "secret",
        },
      },
    );
    await r.text();
  }
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.match(
      line,
      /^PP_TIME b{32} (1234567890abcdef|abcdef1234567890) [0-9]{19} [0-9]{19}$/,
    );
    const [, , , start, end] = line.split(" ");
    assert.ok(BigInt(end) > BigInt(start));
  }
});
