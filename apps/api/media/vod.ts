import { rotation } from "./vod-rotation.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Res,
  StreamableFile,
} from "@nestjs/common";
import type { Response } from "express";
import type db from "oracledb";
import { identify, mediaTx } from "./media-auth.js";
import { readEncrypted, readKey } from "./abr-key.js";
import { VodEdge } from "./vod-edge.js";

const eligible = ` from media_release p
 join media_gate g on g.publisher_id=p.publisher_id and g.title_id=p.title_id and g.revision_no=p.revision_no
 join media_revision r on r.publisher_id=p.publisher_id and r.title_id=p.title_id and r.revision_no=p.revision_no
 join media_copy b on b.publisher_id=p.publisher_id and b.title_id=p.title_id and b.revision_no=p.revision_no
 where p.publisher_id='pp' and g.tech_ok=1 and g.legal_ok=1 and g.editor_ok=1
 and b.digest=json_value(r.payload,'$.source.sha256') and json_value(r.payload,'$.source.origin')='synthetic'
 and json_value(r.payload,'$.rights.id') in ('pp/'||p.title_id||'/eme','pp/'||p.title_id||'/eme-rotate')
 and g.device='web' and g.play_mode='vod' and g.avod=1 and json_value(r.payload,'$.rights.territory')='PL'
 and json_value(r.payload,'$.rights.from')<=:today and json_value(r.payload,'$.rights.until')>:today`;
function local() {
  if (process.env.PP_PROFILE !== "local" || process.env.PP_BIND_POD === "1")
    throw new ForbiddenException();
  return new Date().toISOString().slice(0, 10);
}
async function release(title: string) {
  const today = local();
  const row = await mediaTx(
    async (c) =>
      (
        await c.execute<[string, string, string, string, string]>(
          `select p.access_key,b.digest,json_value(r.payload,'$.rights.from'),json_value(r.payload,'$.rights.until'),json_value(r.payload,'$.rights.id')` +
            eligible +
            " and p.title_id=:title",
          { title, today },
        )
      ).rows?.[0],
  );
  return (
    row && {
      rightsId: row[4],
      release: row[0],
      digest: row[1],
      from: Date.parse(row[2]),
      until: Date.parse(row[3]),
      device: "web",
      mode: "vod",
      territory: "PL",
      avod: true,
      origin: "synthetic",
    }
  );
}

type Filter = { q?: string; after?: string };
export async function catalog(
  c: db.Connection,
  { q = "", after = "" }: Filter,
  today: string,
) {
  if (
    typeof q !== "string" ||
    q.length > 200 ||
    typeof after !== "string" ||
    !/^[A-Za-z0-9_-]{0,64}$/.test(after)
  )
    throw new BadRequestException();
  const rows =
    (
      await c.execute<[string, string, string | null, number | null]>(
        `select p.title_id,json_value(r.payload,'$.name'),json_value(r.payload,'$.episode.series'),json_value(r.payload,'$.episode.number' returning number)` +
          eligible +
          ` and (:cursorId is null or p.title_id>:cursorId) and (:term is null or instr(lower(json_value(r.payload,'$.name')),lower(:term))>0 or instr(lower(json_value(r.payload,'$.episode.series')),lower(:term))>0)
 order by p.title_id fetch first 21 rows only`,
        { today, cursorId: after || null, term: q.trim() || null },
      )
    ).rows ?? [];
  return {
    items: rows.slice(0, 20).map(([title, name, series, episode]) => ({
      title,
      name,
      series,
      episode,
    })),
    next: rows.length > 20 ? rows[19][0] : null,
  };
}
function cookie(header = "") {
  return /(?:^|;\s*)pp_vod=([a-f0-9]{64})(?:;|$)/.exec(header)?.[1] ?? "";
}
function issue(
  res: Response,
  { id, token, expires }: { id: string; token: string; expires: number },
) {
  res.cookie("pp_vod", token, {
    httpOnly: true,
    sameSite: "strict",
    path: "/api/v1/vod/" + id,
    expires: new Date(expires),
  });
  return { id, expires };
}

@Controller("api/v1/vod")
export class VodController {
  private readonly edge = new VodEdge(
    release,
    readEncrypted,
    readKey,
    Date.now,
    rotation,
  );
  @Post("catalog") list(@Body() filter: Filter) {
    const today = local();
    return mediaTx((c) => catalog(c, filter ?? {}, today));
  }
  @Post("cover") async cover(@Headers("authorization") auth: string) {
    if (identify(auth) !== "editor") throw new ForbiddenException();
    return {
      sha256: createHash("sha256")
        .update(await readFile(".local/media/cover.jpg"))
        .digest("hex"),
    };
  }
  @Post("start") async start(
    @Body() body: { title: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    return issue(res, await this.edge.start(body?.title));
  }
  @Post(":id/renew") async renew(
    @Param("id") id: string,
    @Headers("cookie") header: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return issue(res, await this.edge.renew(id, cookie(header)));
  }
  @Post(":id/close") close(
    @Param("id") id: string,
    @Headers("cookie") header: string,
  ) {
    this.edge.close(id, cookie(header));
    return { closed: true };
  }
  @Post(":id/license") license(
    @Param("id") id: string,
    @Headers("cookie") header: string,
    @Body() challenge: { kids: string[] },
  ) {
    return this.edge.license(id, cookie(header), challenge?.kids);
  }
  @Get(":id/:file") async asset(
    @Param("id") id: string,
    @Param("file") file: string,
    @Headers("cookie") header: string,
  ) {
    const bytes = await this.edge.get(id, cookie(header), file);
    return new StreamableFile(bytes, {
      type: file.endsWith(".mpd") ? "application/dash+xml" : "video/mp4",
    });
  }
}
