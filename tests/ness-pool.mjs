import assert from "node:assert/strict";
import { prepareSessions } from "../apps/api/ads/db.ts";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";

// A separate, disposable Oracle instance. Keep the ceiling constant and
// alternate the order to avoid giving only one configuration a warm database.
const close = await isolatedOracle(async (login) => {
  for (const poolMin of [1, 6, 6, 1]) {
    const start = performance.now();
    const pool = await db.createPool({
      ...login,
      user: "PP_DEMO",
      poolAlias: "ness-burst",
      poolMin,
      poolMax: 6,
    });
    try {
      if (poolMin === 6) await prepareSessions(pool);
      const startup = performance.now() - start;
      for (const phase of ["first", "repeat"]) {
        const before = pool.connectionsOpen;
        const samples = await Promise.all(
          Array.from({ length: 16 }, async () => {
            const t = performance.now();
            const c = await pool.getConnection();
            const elapsed = performance.now() - t;
            try {
              const result = await c.execute("select 1 from dual");
              assert.equal(result.rows[0][0], 1);
              await c.execute("select 1 from dual");
              return elapsed;
            } finally {
              await c.close();
            }
          }),
        );
        assert.equal(pool.connectionsInUse, 0);
        console.log({
          poolMin,
          startup: startup.toFixed(2),
          phase,
          before,
          after: pool.connectionsOpen,
          maxWait: Math.max(...samples).toFixed(2),
        });
      }
    } finally {
      await pool.close(1);
    }
  }
});
await close();
