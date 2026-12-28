import { validatePublication } from "./abr.js";
import { withdraw } from "./withdraw.js";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  NotFoundException,
  Post,
  StreamableFile,
} from "@nestjs/common";
import db from "oracledb";
import { authorize } from "./editorial.js";
import { read } from "./index.js";
import { identify, mediaTx } from "./media-auth.js";
type Grant = Parameters<typeof authorize>[1];
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
function admin(header: string) {
  if (identify(header) !== "admin") throw new ForbiddenException();
}
function titleOf(input: { title: string }) {
  if (
    typeof input?.title !== "string" ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(input.title)
  )
    throw new BadRequestException();
  return input.title;
}
export async function publish(c: db.Connection, input: Grant) {
  const { title, version: v, digest, sourceId } = await authorize(c, input);
  const key = { title, v };
  const revision = await read(c, "pp", title, v);
  if (
    !revision ||
    revision.data.tracks.length ||
    revision.data.source.origin !== "synthetic" ||
    ![
      `pp/${title}/eme`,
      `pp/${title}/eme-rotate`,
      `pp/${title}/license`,
    ].includes(revision.data.rights.id) ||
    input.territory !== "PL" ||
    input.device !== "web" ||
    input.mode !== "vod" ||
    !input.avod
  )
    throw new ForbiddenException();
  const rotate = revision.data.rights.id === `pp/${title}/eme-rotate`;
  if (
    rotate &&
    (process.env.PP_PROFILE !== "local" || process.env.PP_BIND_POD === "1")
  )
    throw new ForbiddenException();
  if (rotate || revision.data.rights.id === `pp/${title}/eme`) {
    try {
      await validatePublication(digest, true, rotate);
    } catch {
      throw new ConflictException("ABR_REQUIRED");
    }
  }
  const cover = await readFile(".local/media/cover.jpg");
  if (hash(cover) !== revision.data.artwork.sha256)
    throw new ConflictException();
  await c.execute(
    `insert into media_copy(publisher_id,title_id,revision_no,digest,video,cover)
 select 'pp',:title,:v,digest,source_data,:cover from media_ingest where ingest_id=:sourceId and verdict='accepted'
 and not exists(select 1 from media_copy where publisher_id='pp' and title_id=:title and revision_no=:v)`,
    { ...key, sourceId, cover: { type: db.BLOB, val: cover } },
  );
  const copy = (
    await c.execute<[Buffer, Buffer, string]>(
      "select video,cover,digest from media_copy where publisher_id='pp' and title_id=:title and revision_no=:v",
      key,
      { fetchInfo: { VIDEO: { type: db.BUFFER }, COVER: { type: db.BUFFER } } },
    )
  ).rows?.[0];
  if (
    !copy ||
    copy[2] !== digest ||
    hash(copy[0]) !== digest ||
    hash(copy[1]) !== revision.data.artwork.sha256
  )
    throw new ConflictException();
  await authorize(c, input);
  await c.execute(
    `merge into media_release r using (select :title tid from dual) s on (r.publisher_id='pp' and r.title_id=s.tid)
 when matched then update set revision_no=:v,access_key=:nonce
 when not matched then insert(publisher_id,title_id,revision_no,access_key) values ('pp',:title,:v,:nonce)`,
    { ...key, nonce: randomBytes(32).toString("hex") },
  );
  await c.execute(
    "insert into media_release_log(publisher_id,title_id,revision_no,actor,operation) values('pp',:title,:v,'admin','publish')",
    key,
  );
  return { title, version: v, digest };
}
const live = ` from media_release p
 join media_gate g on g.publisher_id=p.publisher_id and g.title_id=p.title_id and g.revision_no=p.revision_no
 join media_revision r on r.publisher_id=g.publisher_id and r.title_id=g.title_id and r.revision_no=g.revision_no
 join media_copy b on b.publisher_id=p.publisher_id and b.title_id=p.title_id and b.revision_no=p.revision_no
 where p.publisher_id='pp' and b.digest=json_value(r.payload,'$.source.sha256') and p.title_id=:title and g.tech_ok=1 and g.legal_ok=1 and g.editor_ok=1
 and g.device='web' and g.play_mode='vod' and g.avod=1
 and json_value(r.payload,'$.source.origin')='synthetic'
 and json_value(r.payload,'$.rights.territory')='PL'
 and json_value(r.payload,'$.rights.id') in ('pp/'||p.title_id||'/license','pp/'||p.title_id||'/eme','pp/'||p.title_id||'/eme-rotate')
 and json_value(r.payload,'$.rights.from')<=:today and json_value(r.payload,'$.rights.until')>:today`;
const today = () => new Date().toISOString().slice(0, 10);
@Controller("api/v1/media")
export class PublicationController {
  @Post("publish") publish(
    @Headers("authorization") auth: string,
    @Body() input: Grant,
  ) {
    admin(auth);
    return mediaTx((c) => publish(c, input));
  }
  @Post("withdraw") remove(
    @Headers("authorization") auth: string,
    @Body() input: { title: string; version: number; key: string },
  ) {
    admin(auth);
    const title = titleOf(input);
    if (
      typeof input.key !== "string" ||
      !/^[a-f0-9]{64}$/.test(input.key) ||
      !Number.isSafeInteger(input.version)
    )
      throw new BadRequestException();
    return mediaTx(async (c) => {
      if (!(await withdraw(c, title, input.version, "admin", input.key)))
        throw new ConflictException();
      return { withdrawn: true };
    });
  }
  @Post("current") current(
    @Headers("authorization") auth: string,
    @Body() input: { title: string },
  ) {
    admin(auth);
    const title = titleOf(input);
    return mediaTx(async (c) => {
      const row = (
        await c.execute<[number, string, string]>(
          "select p.revision_no,p.access_key,b.digest" + live,
          { title, today: today() },
        )
      ).rows?.[0];
      if (!row) throw new NotFoundException();
      return { title, version: row[0], key: row[1], digest: row[2] };
    });
  }
  @Post("asset") asset(
    @Body() input: { title: string; key: string; part: string },
  ) {
    const title = titleOf(input);
    if (
      typeof input.key !== "string" ||
      !/^[a-f0-9]{64}$/.test(input.key) ||
      !["video", "cover"].includes(input.part)
    )
      throw new BadRequestException();
    const video = input.part === "video";
    return mediaTx(async (c) => {
      const row = (
        await c.execute<[Buffer]>(
          `select b.${video ? "video" : "cover"} as content_bytes${live} and p.access_key=:nonce ${video ? "and json_value(r.payload,'$.rights.id') = 'pp/'||p.title_id||'/license'" : ""}`,
          { title, today: today(), nonce: input.key },
          { fetchInfo: { CONTENT_BYTES: { type: db.BUFFER } } },
        )
      ).rows?.[0];
      if (!row) throw new ForbiddenException();
      return new StreamableFile(row[0], {
        type: video ? "video/webm" : "image/jpeg",
      });
    });
  }
}
