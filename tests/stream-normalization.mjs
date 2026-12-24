import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "oracledb";
import { localOracle } from "../packages/contracts/local-oracle.ts";

const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString: localOracle(process.env.PP_DB_CONNECT),
});
const id = randomUUID();
const audit = (principal) =>
  c.execute(
    "insert into media_role_audit(principal,revision,actor,enabled) values(:principal,1,'admin',:enabled)",
    { principal, enabled: 1 },
  );
const outbox = (version = 1, resource = id) =>
  c.execute(
    "insert into hook_outbox(source_id,event_id,resource_id,resource_version) values('A',:id,:resourceKey,:ver)",
    { id, resourceKey: resource, ver: version },
  );
try {
  const principals = [id.slice(0, 20), id.slice(-20)];
  for (const principal of principals) {
    await c.execute(
      "insert into media_role(principal,enabled,revision) values(:principal,1,1)",
      { principal },
    );
    await audit(principal);
  }
  await assert.rejects(audit(principals[0]), { errorNum: 1 });
  await assert.rejects(audit(id.slice(0, 15)), { errorNum: 2291 });
  await assert.rejects(
    c.execute("update media_role_audit set enabled=2 where principal=:p", {
      p: principals[0],
    }),
    { errorNum: 2290 },
  );
  const ingest = (actor, rev) =>
    c.execute(
      "insert into media_ingest(ingest_id,actor,role_revision,digest,expected_digest,verdict,reason,source_data) values(:id,:actor,:rev,'test','test','accepted','OK',empty_blob())",
      { id: randomUUID(), actor, rev },
    );
  await ingest(principals[0], 1);
  await ingest("admin", 0);
  await assert.rejects(ingest("operator", 0), { errorNum: 2291 });
  await assert.rejects(ingest(id.slice(0, 15), 1), { errorNum: 2291 });
  await c.execute(
    "insert into hook_inbox(source_id,event_id,resource_id,resource_version,body_hash,outcome) values('A',:id,:id,1,'test','stale')",
    { id },
  );
  await assert.rejects(outbox(), { errorNum: 2291 });
  await c.execute(
    "update hook_inbox set outcome='applied' where source_id='A' and event_id=:id",
    { id },
  );
  await assert.rejects(outbox(2), { errorNum: 2291 });
  await assert.rejects(outbox(1, "other"), { errorNum: 2291 });
  await outbox();
  await assert.rejects(
    c.execute(
      "update hook_inbox set outcome='stale' where source_id='A' and event_id=:id",
      { id },
    ),
    { errorNum: 2292 },
  );
  await assert.rejects(
    c.execute(
      "insert into hook_resource(source_id,resource_id,resource_version) values('X',:id,1)",
      { id },
    ),
    { errorNum: 2290 },
  );
  await assert.rejects(
    c.execute(
      "insert into hook_checkpoint(source_id,feed_id,seq_no) values('A',:id,-1)",
      { id },
    ),
    { errorNum: 2290 },
  );
  console.log("Stream role and webhook constraints OK");
} finally {
  await c.rollback();
  await c.close();
}
