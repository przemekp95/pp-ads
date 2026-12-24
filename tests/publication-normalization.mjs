// Run on the local Stream schema after fixture generation. No commits.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import db from "oracledb";
import { localOracle } from "../packages/contracts/local-oracle.ts";
import { publish } from "../dist/apps/api/media/publication.js";
import { withdraw } from "../dist/apps/api/media/withdraw.js";
import { save } from "../dist/apps/api/media/index.js";
import { draft } from "../dist/tests/media-library-fixture.js";

const title = randomUUID();
const id = randomUUID();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const video = Buffer.from("synthetic");
const digest = hash(video);
const cover = hash(await readFile(".local/media/cover.jpg"));
const grant = {
  title,
  version: 1,
  territory: "PL",
  device: "web",
  mode: "vod",
  avod: true,
};
const c = await db.getConnection({
  user: "PP_STREAM",
  password: process.env.STREAM_PASS,
  connectString: localOracle(process.env.PP_DB_CONNECT),
});
try {
  await c.execute(
    `insert into media_ingest(ingest_id,actor,role_revision,digest,expected_digest,verdict,reason,source_data)
  values(:id,'fixture',0,:digest,:digest,'accepted','SQL_FIXTURE',:video)`,
    { id, digest, video: { type: db.BLOB, val: video } },
  );
  for (const publisher of ["pp", "other"]) {
    const data = JSON.parse(
      JSON.stringify(draft())
        .replaceAll("pp/film/", `pp/${title}/`)
        .replaceAll("pp/", `${publisher}/`),
    );
    data.rights.from = "2020-01-01";
    data.rights.until = "2099-01-01";
    data.source.sha256 = digest;
    data.artwork.sha256 = cover;
    data.tracks = [];
    data.bundle.files = [data.source.id, data.artwork.id];
    await save(c, publisher, title, 0, "fixture", data);
    await c.execute(
      `insert into media_gate(publisher_id,title_id,revision_no,source_id,device,play_mode,avod,tech_ok,legal_ok,editor_ok)
      values(:publisher,:title,1,:id,'web','vod',1,1,1,1)`,
      { publisher, title, id },
    );
  }
  for (const sql of [
    "update media_gate set editor_ok=2 where title_id=:title",
    "insert into media_review_log(publisher_id,title_id,revision_no,actor,approved) values('pp',:title,1,'tech',2)",
  ])
    await assert.rejects(c.execute(sql, { title }), { errorNum: 2290 });
  await publish(c, grant);
  await c.execute(
    "update media_copy set digest='bad' where publisher_id='pp' and title_id=:title",
    { title },
  );
  await assert.rejects(publish(c, grant), { name: "ConflictException" });
  await c.execute(
    "update media_copy set digest=:digest where publisher_id='pp' and title_id=:title",
    { digest, title },
  );
  for (const sql of [
    "insert into media_release(publisher_id,title_id,revision_no,access_key) values('other',:title,1,'other')",
    "insert into media_release_log(publisher_id,title_id,revision_no,actor,operation) values('other',:title,1,'admin','publish')",
    "insert into media_review_log(publisher_id,title_id,revision_no,actor,approved) values('missing',:title,1,'tech',1)",
  ])
    await assert.rejects(c.execute(sql, { title }), { errorNum: 2291 });
  await c.execute(
    `insert into media_copy(publisher_id,title_id,revision_no,digest,video,cover)
    select 'other',title_id,revision_no,digest,video,cover from media_copy where publisher_id='pp' and title_id=:title`,
    { title },
  );
  await c.execute(
    "insert into media_release(publisher_id,title_id,revision_no,access_key) values('other',:title,1,'other')",
    { title },
  );
  await publish(c, grant);
  assert.equal(await withdraw(c, title, 1, "admin"), true);
  assert.deepEqual(
    (
      await c.execute(
        "select publisher_id,access_key from media_release where title_id=:title",
        { title },
      )
    ).rows,
    [["other", "other"]],
  );
  assert.deepEqual(
    (
      await c.execute(
        "select publisher_id,operation from media_release_log where title_id=:title order by seq",
        { title },
      )
    ).rows,
    [
      ["pp", "publish"],
      ["pp", "publish"],
      ["pp", "withdraw"],
    ],
  );
} finally {
  await c.rollback();
  await c.close();
}
