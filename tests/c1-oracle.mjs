import assert from "node:assert/strict";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import {
  CompanyDirectory,
  companyFixture,
} from "../dist/apps/api/c1/company.js";
import {
  provisionResources,
  OracleResources,
} from "../dist/apps/api/c1/resources-oracle.js";

const directory = new CompanyDirectory();
const a = companyFixture("alpha", directory),
  b = companyFixture("bravo", directory);
const store = new OracleResources(directory);
const stop = await isolatedOracle();
try {
  const c = await db.getConnection();
  try {
    await provisionResources(c);
    for (const [x, size] of [
      [a, 101],
      [b, 202],
    ]) {
      await store.put(x.campaign, "same", size);
      await store.put(x.owner, x.tenant, size + 1);
      await store.publish(x.finance, "same", "same");
    }
    for (const [x, y, size] of [
      [a, b, 101],
      [b, a, 202],
    ]) {
      assert.equal(await store.read(x.reader, "same"), size);
      assert.equal(await store.download(x.finance, "same"), size);
      await assert.rejects(store.read(x.reader, y.tenant), /unavailable/);
      await assert.rejects(store.download(x.reader, "same"));
      await assert.rejects(store.put(x.reader, "wrong", 1));
      await assert.rejects(store.publish(x.finance, "wrong", y.tenant), {
        errorNum: 2291,
      });
      await assert.rejects(store.download(x.finance, "wrong"), /unavailable/);
      await assert.rejects(
        c.execute(
          "insert into c1_export(tenant_id,export_id,asset_id) values(:tenant,'bad',:asset)",
          { tenant: x.tenant, asset: y.tenant },
        ),
        { errorNum: 2291 },
      );
      await store.publish(x.owner, x.tenant, x.tenant);
      assert.equal(await store.download(x.finance, x.tenant), size + 1);
    }
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      await assert.rejects(store.download(x.finance, y.tenant), /unavailable/);
      const revoke = (actor) =>
        directory.remove(x.owner, directory.authorize(actor, "read").user);
      const pending = store.put(x.campaign, "pending", 9);
      revoke(x.campaign);
      await assert.rejects(pending);
      await assert.rejects(store.read(x.owner, "pending"), /unavailable/);
      await assert.rejects(store.put(x.campaign, "late", 3));
      await assert.rejects(store.read(x.campaign, "same"));
      revoke(x.finance);
      await assert.rejects(store.publish(x.finance, "late", "same"));
      await assert.rejects(store.download(x.finance, "same"));
      await assert.rejects(store.download(x.owner, "late"), /unavailable/);
      revoke(x.reader);
      await assert.rejects(store.read(x.reader, "same"));
    }
    const totals = await c.execute(
      "select (select count(*) from c1_asset),(select count(*) from c1_export) from dual",
    );
    assert.deepEqual(totals.rows, [[4, 4]]);
    console.log(
      "C1 Oracle: 2 companies, 4 assets, 4 exports, 4 foreign key denials, revoked and pending requests denied",
    );
  } finally {
    await c.close();
  }
} finally {
  await stop();
}
