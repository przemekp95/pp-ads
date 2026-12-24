// SQL regression only, entirely rolled back. No approvals or test media survive.
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import assert from "node:assert/strict";
import db from "oracledb";
import { acquireMedia } from "../dist/apps/api/media/media-auth.js";
import { authorize } from "../dist/apps/api/media/editorial.js";
import { save } from "../dist/apps/api/media/index.js";
import { draft } from "../dist/tests/media-library-fixture.js";
const title = randomUUID();
const data = JSON.parse(
  JSON.stringify(draft()).replaceAll("pp/film/", `pp/${title}/`),
);
data.rights.from = "2020-01-01";
data.rights.until = "2099-01-01";
const id = randomUUID();
const c = await acquireMedia();
try {
  await c.execute(
    `insert into media_ingest(ingest_id,actor,role_revision,digest,expected_digest,verdict,reason,source_data) values(:id,'fixture',0,:hash,:hash,'accepted','SQL_FIXTURE',empty_blob())`,
    { id, hash: data.source.sha256 },
  );
  for (let version = 1; version <= 80; version++) {
    await save(c, "pp", title, version - 1, "fixture", data);
    await c.execute(
      `insert into media_gate(title_id,revision_no,source_id,device,play_mode,avod,tech_ok,legal_ok,editor_ok) values(:title,:v,:id,'web','vod',1,1,1,1)`,
      { title, v: version, id },
    );
    if (version === 1 || version === 80) {
      const spy = mock.method(c, "execute");
      const t = performance.now();
      try {
        const result = await authorize(c, {
          title,
          version,
          territory: "PL",
          device: "web",
          mode: "vod",
          avod: true,
        });
        assert.equal(result.sourceId, id);
        assert.equal(result.version, version);
        assert.equal(spy.mock.callCount(), 2);
        console.log({ version, queries: 2, ms: performance.now() - t });
      } finally {
        spy.mock.restore();
      }
    }
  }
} finally {
  await c.rollback();
  await c.close();
}
const waits = [];
const held = await Promise.all(
  Array.from({ length: 16 }, async () => {
    const started = performance.now();
    const conn = await acquireMedia();
    waits.push(performance.now() - started);
    try {
      await conn.execute("select 1 from dual");
    } finally {
      await conn.close();
    }
  }),
);
const pool = db.getPool("media_local");
console.log({
  acquisitions: held.length,
  open: pool.connectionsOpen,
  maxWaitMs: Math.max(...waits),
});
assert.ok(pool.connectionsOpen <= 4);
await pool.close(0);
