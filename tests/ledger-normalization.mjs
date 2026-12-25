import test from "node:test";
import assert from "node:assert/strict";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction } from "../apps/api/ads/db.ts";
import { migrateDecisions } from "../apps/api/ads/decisions.ts";
import { migrateHolds } from "../apps/api/ads/reservations.ts";
import { migrateLedger } from "../apps/api/ads/ledger.ts";

test("ledger upgrades reject inconsistent history and guard future writes", async (t) => {
  const close = await isolatedOracle();
  try {
    const exec = (sql) => transaction((c) => c.execute(sql));
    const choice = `insert into ad_choice(occurrence,fingerprint,outcome,reason) values ('o','sig','{"fill":true,"campaign":"p","version":1,"spot":"s"}','selected')`;
    const hold = `insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms) values ('o','p',1,20,'1970-01-01',0,10)`;
    await transaction(async (c) => {
      await c.execute(
        "create table house_campaign(id varchar2(36) primary key,tenant_id varchar2(64),version number)",
      );
      await c.execute(
        "create table house_revision(campaign_id varchar2(36),version number,cpm number,spot_id varchar2(36),primary key(campaign_id,version))",
      );
      await c.execute("insert into house_campaign values ('p','t',1)");
      await c.execute("insert into house_revision values ('p',1,2,'s')");
      await c.execute(
        "create table ad_choice (occurrence varchar2(36) primary key,fingerprint varchar2(64) not null,outcome varchar2(1000) not null,reason varchar2(80) not null, created_at timestamp with time zone default systimestamp not null)",
      );
      await migrateHolds(c);
      await migrateLedger(c);
      await c.execute(choice);
      await c.execute(hold.replace(",20,", ",21,"));
    });
    await assert.rejects(migrateDecisions(), /Inconsistent ledger/);
    await exec("update ad_hold set micros=20");
    await exec(choice.replace("'o'", "'archive'"));
    await exec(
      "update ad_choice set created_at=timestamp '2026-01-01 00:00:00 UTC' where occurrence='archive'",
    );
    await assert.rejects(migrateDecisions(), /Inconsistent ledger/);
    await t.test(
      "reject invalid and future cutoffs before marking historical choices",
      async () => {
        for (const date of [new Date(NaN), new Date(Date.now() + 86400000)]) {
          await assert.rejects(migrateDecisions(date), /Invalid ledger start/);
        }
        assert.deepEqual(
          (
            await exec(
              "select pre_ledger from ad_choice where occurrence='archive'",
            )
          ).rows,
          [[0]],
        );
      },
    );
    await migrateDecisions(new Date("2026-01-02T00:00:00Z"));
    await assert.rejects(exec(hold.replace("'o'", "'archive'")), /ORA-20061/);
    await assert.rejects(
      exec(
        choice
          .replace("'o'", "'bypass'")
          .replace("reason)", "reason,pre_ledger)")
          .replace("'selected')", "'selected',1)"),
      ),
      /ORA-20063/,
    );
    await t.test(
      "resume missing foreign key without reclassifying history",
      async () => {
        await exec("alter table ad_hold drop constraint ad_final_ref");
        await migrateDecisions();
        assert.deepEqual(
          (
            await exec(
              "select status,validated from user_constraints where constraint_name='AD_FINAL_REF'",
            )
          ).rows,
          [["ENABLED", "VALIDATED"]],
        );
        assert.deepEqual(
          (
            await exec(
              "select pre_ledger from ad_choice where occurrence='archive'",
            )
          ).rows,
          [[1]],
        );
      },
    );
    await t.test(
      "reject a disabled guard even with all constraints present",
      async () => {
        await exec("alter trigger ad_choice_guard disable");
        try {
          await assert.rejects(migrateDecisions(), /Ledger guards unavailable/);
        } finally {
          await exec("alter trigger ad_choice_guard enable");
        }
      },
    );
    await migrateDecisions();
    const empty = choice
      .replace("'o'", "'empty'")
      .replace(/\{.*\}/, '{"fill":false}');
    await exec(empty);
    await assert.rejects(
      exec(empty.replace("'empty'", "'bad'").replace('{"fill":false}', "{}")),
      /ORA-02290/,
    );
    await assert.rejects(exec(hold.replace("'o'", "'empty'")), /ORA-20061/);
    await transaction(async (c) => {
      await c.execute(choice.replace("'o'", "'release'"));
      await c.execute(hold.replace("'o'", "'release'"));
      await c.execute(
        "update ad_hold set state='released' where occurrence='release'",
      );
      await c.execute(
        "insert into ad_settlement values ('release','released',0,1)",
      );
    });
    await assert.rejects(
      exec("update ad_hold set micros=30 where occurrence='o'"),
      /ORA-20061/,
    );
    await assert.rejects(
      exec("update ad_settlement set debit_micros=1"),
      /ORA-20062/,
    );
    await assert.rejects(
      exec("update ad_choice set outcome='{}'"),
      /ORA-20063/,
    );
    const spent = "update ad_hold set state='spent' where occurrence='o'";
    await assert.rejects(exec(spent), /ORA-02291/);
    await assert.rejects(exec(choice.replace("'o'", "'x'")), /ORA-02291/);
    for (const bad of [
      hold.replace(",20,", ",10,"),
      hold.replace("01-01", "01-02"),
      hold.replace(",0,10", ",0,0"),
    ]) {
      await assert.rejects(
        transaction(async (c) => {
          await c.execute(choice.replace("'o'", "'x'"));
          await c.execute(bad.replace("'o'", "'x'"));
        }),
        /ORA-20061|ORA-02290/,
      );
    }
    await assert.rejects(
      transaction(async (c) => {
        await c.execute(choice.replace("'o'", "'x'").replace('"s"', '"wrong"'));
        await c.execute(hold.replace("'o'", "'x'"));
      }),
      /ORA-20061/,
    );
    await t.test(
      "upgrade only the shipped hold guard without rewriting choices",
      async () => {
        const source = async () =>
          (
            await exec(
              "select text from user_source where name='AD_HOLD_GUARD' and type='TRIGGER' order by line",
            )
          ).rows
            .flat()
            .join("")
            .trim();
        const choices = async () =>
          (
            await exec(
              "select occurrence,fingerprint,outcome,reason,pre_ledger from ad_choice order by occurrence",
            )
          ).rows;
        const before = await choices();
        const old = (await source())
          .replace(/^trigger (if not exists )?/i, "create or replace trigger ")
          .replace("/*+ index(a ad_choice_verify) */ ", "");
        await exec(old);
        await exec("drop index ad_choice_verify");
        assert.doesNotMatch(await source(), /ad_choice_verify/i);
        await migrateDecisions();
        assert.match(await source(), /index\(a ad_choice_verify\)/i);
        assert.deepEqual(await choices(), before);
        await assert.rejects(
          transaction(async (c) => {
            await c.execute(
              choice.replace("'o'", "'bad'").replace('"s"', '"wrong"'),
            );
            await c.execute(hold.replace("'o'", "'bad'"));
          }),
          /ORA-20061/,
        );
      },
    );
    await t.test(
      "upgrade the pre-113 settlement guard once and preserve existing holds",
      async () => {
        const source = async () =>
          (
            await exec(
              "select text from user_source where name='AD_SETTLEMENT_GUARD' and type='TRIGGER' order by line",
            )
          ).rows
            .flat()
            .join("");
        const ledger = async () =>
          (
            await exec(
              "select h.occurrence,h.state,h.micros,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence order by h.occurrence",
            )
          ).rows;
        const before = await ledger();
        assert.ok(before.length);
        // Recreate the objects as installed before the covering index existed.
        await exec("drop trigger ad_settlement_guard");
        await exec("drop index ad_hold_verify");
        await exec(`create trigger if not exists ad_settlement_guard
before insert or update on ad_settlement for each row
declare ok number;
begin
 if updating then raise_application_error(-20062,'Immutable settlement'); end if;
 select count(*) into ok from ad_hold where occurrence=:new.occurrence
 and state=:new.result_state and :new.debit_micros=case state when 'spent' then micros else 0 end;
 if ok<>1 then raise_application_error(-20062,'Invalid settlement'); end if;
end;`);
        assert.match(await source(), /select count\(\*\) into ok/i);
        await exec("alter trigger ad_settlement_guard disable");
        try {
          await assert.rejects(migrateDecisions(), /Ledger guards unavailable/);
        } finally {
          await exec("alter trigger ad_settlement_guard enable");
        }
        await migrateDecisions();
        const upgraded = await source();
        assert.match(upgraded, /index\(h ad_hold_verify\)/i);
        assert.match(upgraded, /when no_data_found/i);
        assert.doesNotMatch(upgraded, /select count\(\*\) into ok/i);
        const ddlTime = async () =>
          (
            await exec(
              "select last_ddl_time from user_objects where object_name='AD_SETTLEMENT_GUARD' and object_type='TRIGGER' and status='VALID'",
            )
          ).rows[0][0];
        const installed = await ddlTime();
        // LAST_DDL_TIME has one-second resolution.
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await migrateDecisions();
        assert.deepEqual(await ddlTime(), installed);
        assert.deepEqual(await ledger(), before);
        await assert.rejects(
          exec("update ad_settlement set debit_micros=1"),
          /ORA-20062/,
        );
      },
    );
    for (const values of ["'released',0", "'spent',19"]) {
      await assert.rejects(
        transaction(async (c) => {
          await c.execute(spent);
          await c.execute(`insert into ad_settlement values ('o',${values},1)`);
        }),
        /ORA-20062|ORA-02291/,
      );
    }
    await transaction(async (c) => {
      await c.execute(spent);
      await c.execute("insert into ad_settlement values ('o','spent',20,1)");
    });
    await migrateDecisions();
    assert.deepEqual(
      (
        await exec(
          "select spent_micros,debit_micros,mismatches from ad_balance",
        )
      ).rows,
      [[20, 20, 0]],
    );
  } finally {
    await close();
  }
});
