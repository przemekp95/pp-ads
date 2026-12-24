import { withdraw } from "./withdraw.js";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Post,
} from "@nestjs/common";
import type db from "oracledb";
import { identify, mediaTx } from "./media-auth.js";
import { save, snapshot, type MediaDraft } from "./index.js";
type Scope = { device: string; mode: string; territory: string; avod: boolean };
type Ref = { title: string; version: number };
type Input = Scope & {
  title: string;
  base: number;
  data: MediaDraft;
  sourceId: string;
};
function valid(value: unknown): asserts value {
  if (!value) throw new BadRequestException();
}
function scope(value: Scope) {
  valid(
    value &&
      typeof value.territory === "string" &&
      /^[A-Z]{2}$/.test(value.territory) &&
      typeof value.avod === "boolean" &&
      ["web", "tv", "mobile"].includes(value.device) &&
      ["vod", "live", "catchup", "timeshift"].includes(value.mode),
  );
}
async function lock(c: db.Connection, ref: Ref) {
  valid(
    ref &&
      typeof ref.title === "string" &&
      /^[A-Za-z0-9_-]{1,64}$/.test(ref.title) &&
      Number.isSafeInteger(ref.version) &&
      ref.version > 0,
  );
  const key = { title: ref.title, v: ref.version };
  const r = await c.execute(
    "select revision_no from media_gate where publisher_id='pp' and title_id=:title and revision_no=:v for update wait 2",
    key,
  );
  if (!r.rows?.length) throw new ForbiddenException();
  return key;
}
export async function authorize(c: db.Connection, ref: Ref & Scope) {
  scope(ref);
  const key = await lock(c, ref);
  // Re-read after the lock. A prior approver or replacement may have just committed.
  const row = (
    await c.execute<[string, string, string, string]>(
      `select g.source_id,i.digest,json_value(r.payload,'$.rights.from'),json_value(r.payload,'$.rights.until')
 from media_gate g join media_revision r on r.publisher_id=g.publisher_id and r.title_id=g.title_id and r.revision_no=g.revision_no
 join media_ingest i on i.ingest_id=g.source_id
 where g.publisher_id='pp' and g.title_id=:title and g.revision_no=:v and g.tech_ok=1 and g.legal_ok=1 and g.editor_ok=1
 and i.verdict='accepted' and i.digest=json_value(r.payload,'$.source.sha256')
 and g.device=:device and g.play_mode=:playMode and g.avod=:avod and json_value(r.payload,'$.rights.territory')=:territory
 and not exists(select 1 from media_revision x where x.publisher_id=g.publisher_id and x.title_id=g.title_id and x.revision_no>g.revision_no)`,
      {
        ...key,
        device: ref.device,
        playMode: ref.mode,
        avod: Number(ref.avod),
        territory: ref.territory,
      },
    )
  ).rows?.[0];
  const now = Date.now();
  if (!row || !(Date.parse(row[2]) <= now && now < Date.parse(row[3])))
    throw new ForbiddenException();
  return { title: key.title, version: key.v, sourceId: row[0], digest: row[1] };
}
@Controller("api/v1/media")
export class EditorialController {
  @Post("draft") draft(
    @Headers("authorization") auth: string,
    @Body() input: Input,
  ) {
    const actor = identify(auth);
    if (actor !== "editor") throw new ForbiddenException();
    scope(input);
    const { title, base, data, sourceId, device, mode, avod } = input;
    valid(typeof sourceId === "string" && /^[a-f0-9]{32}$/.test(sourceId));
    try {
      snapshot("pp", title, base, actor, data);
    } catch {
      throw new BadRequestException();
    }
    valid(input.territory === data.rights.territory);
    return mediaTx(async (c) => {
      if (base > 0) await lock(c, { title, version: base });
      const source = await c.execute(
        "select 1 from media_ingest where ingest_id=:id and digest=:digest and verdict='accepted'",
        { id: sourceId, digest: data.source.sha256 },
      );
      if (!source.rows?.length) throw new ForbiddenException();
      try {
        await save(c, "pp", title, base, actor, data);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "Media revision conflict"
        )
          throw new ConflictException();
        throw error;
      }
      const version = base + 1;
      await c.execute(
        "insert into media_gate(publisher_id,title_id,revision_no,source_id,device,play_mode,avod) values ('pp',:title,:v,:sourceId,:device,:playMode,:avod)",
        {
          title,
          v: version,
          sourceId,
          device,
          playMode: mode,
          avod: Number(avod),
        },
      );
      return { title, version };
    });
  }
  @Post("review") review(
    @Headers("authorization") auth: string,
    @Body() input: Ref & { approve: boolean },
  ) {
    const actor = identify(auth);
    if (actor !== "tech" && actor !== "legal" && actor !== "editor")
      throw new ForbiddenException();
    valid(typeof input?.approve === "boolean");
    return mediaTx(async (c) => {
      const key = await lock(c, input);
      const approved = Number(input.approve);
      const updated = await c.execute(
        `update media_gate set ${actor}_ok=:approved where publisher_id='pp' and title_id=:title and revision_no=:v and (:approved=0 or not exists(select 1 from media_revision where publisher_id='pp' and title_id=:title and revision_no>:v))`,
        { ...key, approved },
      );
      if (updated.rowsAffected !== 1) throw new ConflictException();
      await c.execute(
        "insert into media_review_log(publisher_id,title_id,revision_no,actor,approved) values ('pp',:title,:v,:actor,:approved)",
        { ...key, actor, approved },
      );
      if (!approved) await withdraw(c, key.title, key.v, actor);
      return { actor, approved: input.approve };
    });
  }
  @Post("authorize") check(
    @Headers("authorization") auth: string,
    @Body() input: Ref & Scope,
  ) {
    if (identify(auth) !== "admin") throw new ForbiddenException();
    return mediaTx((c) => authorize(c, input));
  }
}
