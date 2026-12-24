import { randomUUID, randomBytes } from "node:crypto";
import { sign } from "../dist/packages/contracts/sign.js";
import { Decisions } from "../dist/apps/api/ads/decisions.js";
import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { migrateHouse, migrateDecisions } from "../dist/apps/api/ads/index.js";
import { receipt, recordSettlement } from "../dist/apps/api/ads/ledger.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import * as ads from "../dist/apps/api/ads/index.js";

test("isolated Oracle ledger", async (t) => {
  const close = await isolatedOracle();
  try {
    await migrateHouse();
    await migrateDecisions();
    await transaction(async (c) => {
      await c.execute(
        "insert into house_campaign(id,version) values ('proof',1)",
      );
      await c.execute(
        "insert into house_revision(campaign_id,version,payload) values ('proof',1,'{}')",
      );
      await c.execute(
        "insert into house_campaign(id,version) values ('other',1)",
      );
      await c.execute(
        "insert into house_revision(campaign_id,version,payload) values ('other',1,'{}')",
      );
      for (const [id, expiry] of [
        ["old", 1],
        ["other", 1],
        ["live", Date.now() + 600000],
        ["racing", 1],
      ]) {
        await c.execute(
          "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:id,'test','{}','fixture')",
          { id },
        );
        await c.execute(
          "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms) values (:id,:campaign,1,20000,'2026-01-01',0,:expiry)",
          { id, expiry, campaign: id === "other" ? "other" : "proof" },
        );
      }
    });
    await t.test(
      "slow replica cannot spend a hold expired in Oracle",
      async (ctx) => {
        ctx.mock.method(Date, "now", () => 0);
        await assert.rejects(
          transaction((c) => recordSettlement(c, "proof", "old", "spent")),
          { status: 409 },
        );
      },
    );
    await t.test(
      "missing hold returns 404 and releases the campaign lock",
      async () => {
        const probe = await db.getConnection();
        try {
          await assert.rejects(
            transaction((c) =>
              recordSettlement(c, "proof", "missing", "released"),
            ),
            { status: 404 },
          );
          const head = await probe.execute(
            "select version from house_campaign where id='proof' for update nowait",
          );
          assert.deepEqual(head.rows, [[1]]);
        } finally {
          await probe.close();
        }
      },
    );
    await t.test(
      "inconsistent transition acknowledgement rolls back both writes",
      async () => {
        await assert.rejects(
          transaction(async (c) => {
            const inconsistent = {
              async execute(...args) {
                const result = await c.execute(...args);
                assert.equal(result.outBinds.applied, 1);
                return { outBinds: { ...result.outBinds, applied: 0 } };
              },
            };
            await recordSettlement(inconsistent, "proof", "live", "spent");
          }),
          /Unexpected settlement transition/,
        );
        await transaction(async (c) => {
          const saved = await c.execute(
            "select h.state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.occurrence='live'",
          );
          assert.deepEqual(saved.rows, [["held", null]]);
        });
      },
    );
    const lock = await db.getConnection();
    try {
      await lock.execute(
        "select version from house_campaign where id='proof' for update",
      );
      await lock.execute(
        "update ad_hold set state='spent' where occurrence='racing'",
      );
      await lock.execute(
        "insert into ad_settlement values ('racing','spent',20000,0)",
      );
      await t.test(
        "report reads committed snapshot while another session owns the campaign",
        async () => {
          const r = await transaction((c) => receipt(c, "proof", "live"));
          assert.equal(r.reservedMicros, 20000);
          assert.equal(r.count, 0);
          assert.equal(r.reconciled, true);
        },
      );
      await t.test(
        "skip busy campaign without stealing a pending confirmation",
        async () => {
          await ads.expireReservations();
          await transaction(async (c) =>
            assert.deepEqual(
              (
                await c.execute(
                  "select occurrence,state from ad_hold where occurrence in ('other','old') order by 1",
                )
              ).rows,
              [
                ["old", "held"],
                ["other", "released"],
              ],
            ),
          );
        },
      );
      await lock.commit();
    } finally {
      await lock.close();
    }
    await t.test(
      "concurrent recovery closes only expired holds once",
      async () => {
        await Promise.all([ads.expireReservations(), ads.expireReservations()]);
        await ads.expireReservations();
        await transaction(async (c) => {
          assert.deepEqual(
            (
              await c.execute(
                "select h.occurrence,h.state,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence order by 1",
              )
            ).rows,
            [
              ["live", "held", null, null],
              ["old", "released", "released", 0],
              ["other", "released", "released", 0],
              ["racing", "spent", "spent", 20000],
            ],
          );
          await recordSettlement(c, "proof", "live", "spent");
          const r = await receipt(c, "proof", "live");
          assert.equal(r.spentMicros, 40000);
          assert.equal(r.reconciled, true);
          await c.execute(
            "update ad_settlement set debit_micros=1 where occurrence='old'",
          );
          assert.equal((await receipt(c, "proof", "live")).reconciled, false);
          await c.rollback();
        });
      },
    );
    await t.test(
      "report failure after write preserves one committed charge on retry",
      async (ctx) => {
        const key = randomBytes(32).toString("hex");
        ctx.mock.property(process, "env", { ...process.env, ISSUER_KEY: key });
        const occurrence = randomUUID();
        const expires = Date.now() + 60000;
        const ticket = sign(
          {
            publisher: "PP Stream",
            category: "science",
            placement: "pre-roll",
            content: "orbita",
            occurrence,
            session: randomUUID(),
            scope: "session",
            rights: true,
            codecs: ["vp9"],
            maxSeconds: 10,
            expires,
          },
          key,
        );
        await transaction(async (c) => {
          await c.execute(
            "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:occ,:sig,:data,'fixture')",
            {
              occ: occurrence,
              sig: ticket.signature,
              data: JSON.stringify({ fill: true, campaign: "proof" }),
            },
          );
          await c.execute(
            "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms) values (:occ,'proof',1,20000,'2026-01-01',0,:expires)",
            { occ: occurrence, expires },
          );
        });
        const api = new Decisions();
        const exec = db.Connection.prototype.execute;
        const fault = ctx.mock.method(
          db.Connection.prototype,
          "execute",
          async function (sql, ...args) {
            if (sql.includes("from ad_hold h join ad_balance b"))
              throw Error("lost report");
            return exec.call(this, sql, ...args);
          },
        );
        try {
          await assert.rejects(api.confirm(ticket), /lost report/);
        } finally {
          fault.mock.restore();
        }
        await transaction(async (c) => {
          const committed = await c.execute(
            "select count(*) from ad_settlement where occurrence=:occ and result_state='spent'",
            { occ: occurrence },
          );
          assert.deepEqual(committed.rows, [[1]]);
        });
        // A replay of this committed debit is read-only, even while another
        // impression owns the campaign. Do not mask the lock with a timer.
        const writer = await db.getConnection();
        let retry;
        try {
          await writer.execute(
            "select id from house_campaign where id='proof' for update",
          );
          retry = await api.confirm(ticket);
        } finally {
          await writer.rollback();
          await writer.close();
        }
        await assert.rejects(api.release(ticket), { status: 409 });
        assert.equal(retry.duplicate, true);
        assert.equal(retry.spentMicros, 40000);
        assert.equal(retry.count, 2);
        assert.equal(retry.reconciled, true);
      },
    );
  } finally {
    await close();
  }
});
