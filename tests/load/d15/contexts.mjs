import { verify } from "../../../dist/packages/contracts/sign.js";
import { writeFileSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import db from "oracledb";
const { PP_BATCH, PP_PROOF, PP_DB_CONNECT, DB_PASS, ISSUER_KEY } = process.env;
assert.equal(PP_PROOF, "1");
assert.equal(PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const origin = "http://127.0.0.1:4322";
if (process.argv[2] === "issue") {
  const batch = [];
  for (let i = 0; i < 10; i++) {
    const response = await fetch(`${origin}/api/v1/stream/break`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: '{"vp9":true}',
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(response.status, 201);
    const signed = await response.json();
    verify(signed, ISSUER_KEY, Date.now());
    assert.equal(signed.context.content, "orbita");
    batch.push(signed);
  }
  assert.equal(new Set(batch.map((x) => x.context.occurrence)).size, 10);
  writeFileSync(PP_BATCH, JSON.stringify(batch), { flag: "wx", mode: 0o600 });
} else {
  const batch = JSON.parse(readFileSync(PP_BATCH, "utf8"));
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: DB_PASS,
    connectString: PP_DB_CONNECT,
  });
  try {
    for (const { context } of batch) {
      const { rows } = await c.execute(
        "select h.state,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.occurrence=:id",
        { id: context.occurrence },
      );
      assert.deepEqual(rows, [["released", "released", 0]]);
    }
    console.log("Oracle verified", batch.length, "released, 0 debited");
  } finally {
    await c.close();
  }
}
