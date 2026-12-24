import { seedCampaign } from "./ads-fixture.mjs";
import { migrateBalances } from "../dist/apps/api/ads/balances.js";
import { migrateReporting } from "../dist/apps/api/ads/reporting.js";
import { randomUUID, randomBytes } from "node:crypto";
import { createHttp } from "../dist/apps/api/main.js";
import db from "oracledb";
import assert from "node:assert/strict";
import test from "node:test";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateHouse } from "../dist/apps/api/ads/index.js";
import { migrateLedger, receipt } from "../dist/apps/api/ads/ledger.js";
import {
  migrateHolds,
  balance,
  businessDay,
} from "../dist/apps/api/ads/reservations.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { refreshReports, readReport } from "../dist/apps/api/ads/reporting.js";

test("backfill, deltas, expiry, retry and historical corrections", async (t) => {
  const close = await isolatedOracle();
  try {
    await migrateHouse();
    const day = businessDay(Date.now());
    await transaction(async (c) => {
      await c.execute(
        "create table ad_choice (occurrence varchar2(36) primary key)",
      );
      await migrateHolds(c);
      await migrateLedger(c);
      await seedCampaign(c, "p");
      for (const [id, state, expires] of [
        ["old", "spent", 1],
        ["live", "held", Date.now() + 60000],
        ["unused", "held", 1],
      ]) {
        await c.execute("insert into ad_choice values (:id)", { id });
        await c.execute(
          "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms,state) values (:id,'p',1,11,:day,0,:expires,:state)",
          { id, state, day: id === "old" ? "2020-01-02" : day, expires },
        );
      }
      await c.execute("insert into ad_settlement values('old','spent',11,0)");
    });
    // Historical corrections exercise the legacy schema before immutable ledger guards.
    const migrateLegacy = () =>
      transaction(async (c) => {
        await migrateHolds(c);
        await migrateLedger(c);
        await migrateReporting(c);
        await migrateBalances(c);
      });
    await migrateLegacy();
    await migrateLegacy();
    await t.test(
      "replica can start during hold and account transactions",
      async () => {
        const writer = await db.getConnection();
        try {
          await writer.execute(
            "select id from house_campaign where id='p' for update",
          );
          const update = await writer.execute(
            "update ad_hold set expires_ms=expires_ms+1 where occurrence='live'",
          );
          assert.equal(update.rowsAffected, 1);
          await writer.execute(
            "insert into pp_member values ('test-lock','demo','sample','tenant','author',1)",
          );
          await migrateHouse();
          await migrateLegacy();
        } finally {
          await writer.rollback();
          await writer.close();
        }
      },
    );
    async function check(amount, daily, count, mismatch) {
      await transaction(async (c) => {
        assert.deepEqual(
          (
            await c.execute(
              "select spent_micros,spent_count,mismatches from ad_balance where campaign_id='p'",
            )
          ).rows,
          [[amount, count, mismatch]],
        );
        const actual = await balance(c, "p", Date.now());
        assert.deepEqual(actual, {
          spent: amount + (count === 1 ? 11 : 0),
          daily,
        });
        const execute = c.execute.bind(c);
        c.execute = async (sql, ...args) => {
          assert.doesNotMatch(
            sql,
            /join ad_settlement/i,
            "hot path must not scan settlement history",
          );
          return execute(sql, ...args);
        };
        const r = await receipt(c, "p", "live");
        assert.equal(r.count, count);
        assert.equal(r.reconciled, mismatch === 0);
      });
    }
    await check(11, 11, 1, 0);
    await refreshReports();
    await transaction(async (c) => {
      assert.equal((await readReport(c, "p")).freshness, "fresh");
      await c.execute(
        "update ad_hold set state='spent' where occurrence='live'",
      );
      await c.execute("insert into ad_settlement values ('live','spent',11,2)");
      assert.equal((await readReport(c, "p")).freshness, "stale");
      await c.rollback();
    });
    await check(11, 11, 1, 0);
    await transaction(async (c) => {
      await c.execute(
        "update ad_hold set state='spent' where occurrence='live'",
      );
    });
    await check(22, 11, 2, 1);
    await transaction((c) =>
      c.execute("insert into ad_settlement values ('live','spent',11,2)"),
    );
    await check(22, 11, 2, 0);
    await transaction((c) =>
      c.execute(
        "update ad_settlement set debit_micros=5 where occurrence='old'",
      ),
    );
    await check(22, 11, 2, 1);
    await refreshReports();
    await transaction(async (c) => {
      const report = await readReport(c, "p");
      assert.equal(report.mismatches, 1);
      assert.equal(report.spentMicros, 16);
      assert.equal((await receipt(c, "p", "old")).spentMicros, 16);
    });
    await transaction((c) =>
      c.execute("delete from ad_settlement where occurrence='old'"),
    );
    await check(22, 11, 2, 1);
    await transaction((c) =>
      c.execute("insert into ad_settlement values ('old','spent',11,0)"),
    );
    await check(22, 11, 2, 0);
    await t.test(
      "concurrent cost and debit edits agree after both sessions commit",
      async () => {
        const a = await db.getConnection(),
          b = await db.getConnection();
        try {
          await a.execute(
            "update ad_hold set micros=12 where occurrence='old'",
          );
          const pending = b.execute(
            "update ad_settlement set debit_micros=12 where occurrence='old'",
          );
          await new Promise((resolve) => setTimeout(resolve, 150));
          await a.commit();
          await pending;
          await b.commit();
        } finally {
          await a.close();
          await b.close();
        }
        await check(23, 11, 2, 0);
      },
    );
    await t.test(
      "audit requires reviewer for the campaign tenant",
      async (ctx) => {
        const id = randomUUID(),
          foreign = randomUUID();
        const author = randomBytes(32).toString("hex"),
          reviewer = randomBytes(32).toString("hex");
        ctx.mock.property(process, "env", {
          ...process.env,
          AUTHOR_TOKEN: author,
          REVIEWER_TOKEN: reviewer,
          PP_PROFILE: "local",
        });
        await transaction(async (c) => {
          await seedCampaign(c, id);
          await seedCampaign(c, foreign, "other");
        });
        const app = await createHttp("ads");
        try {
          await app.listen(0, "127.0.0.1");
          const origin = await app.getUrl();
          const get = (campaign, token) =>
            fetch(origin + "/api/v1/campaigns/" + campaign + "/audit", {
              headers: { origin, authorization: "Bearer " + token },
            });
          assert.equal((await get(id, "viewer")).status, 401);
          assert.equal((await get(id, author)).status, 403);
          assert.equal((await get(foreign, reviewer)).status, 404);
          const result = await get(id, reviewer);
          assert.equal(result.status, 200);
          const empty = await result.json();
          assert.equal(empty.freshness, "fresh");
          assert.equal(empty.campaign, id);
          assert.equal(empty.reconciled, true);
          assert.equal(empty.holds, 0);
          assert.equal(empty.mismatches, 0);
          assert.equal(empty.spentMicros, 0);
          assert.equal(empty.expectedMicros, 0);
        } finally {
          await app.close();
        }
      },
    );
    await t.test("partial restore must never quietly zero funds", async () => {
      await transaction((c) => c.execute("truncate table ad_daily"));
      await migrateLegacy();
      await check(23, 11, 2, 0);
    });
  } finally {
    await close();
  }
});
