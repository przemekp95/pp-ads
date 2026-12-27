import { withConnection } from "./db.js";
import { readDaily } from "./daily-audit.js";
import { readReport } from "./reporting.js";
import { federationPrincipal } from "./federation.js";
import { principal } from "./principal.js";
import {
  BadRequestException,
  NotFoundException,
  Controller,
  Get,
  Post,
  Req,
  Param,
  Query,
  Headers,
  Body,
  ForbiddenException,
  StreamableFile,
  ParseUUIDPipe,
  UseGuards,
  type ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";
import { spawn } from "node:child_process";
import { advance, fields, page, version, type Actor } from "./house-rules.js";
import {
  createHouse,
  getHouse,
  listHouse,
  readSpot,
  updateHouse,
} from "./house-store.js";

type Session = Request & { actor: Actor; principalId: string; tenant: string };
class Roles {
  async canActivate(ctx: ExecutionContext) {
    const request = ctx.switchToHttp().getRequest<Session>();
    const { role, id, tenant } =
      request.headers.authorization === "Bearer pp-session"
        ? await federationPrincipal(request)
        : {
            ...(await principal(request.headers.authorization)),
            tenant: "pp-solutions",
          };
    request.tenant = tenant;
    request.actor = role;
    request.principalId = id;
    return true;
  }
}
async function checkVideo(data: unknown) {
  if (
    !Buffer.isBuffer(data) ||
    data.length < 4 ||
    data.readUInt32BE() !== 0x1a45dfa3
  )
    throw new BadRequestException();
  const ok = await new Promise<boolean>((resolve) => {
    const proc = spawn(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-f",
        "matroska",
        "-count_frames",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,nb_read_frames:format=duration",
        "-of",
        "json",
        "pipe:0",
      ],
      { timeout: 5000, killSignal: "SIGKILL", env: { PATH: process.env.PATH } },
    );
    let output = "",
      error = false;
    proc.on("error", () => resolve(false));
    proc.stdin.on("error", () => resolve(false));
    proc.stderr.on("data", () => {
      error = true;
    });
    proc.stdout.on("data", (chunk) => {
      if (output.length > 8192) proc.kill("SIGKILL");
      else output += chunk;
    });
    proc.on("close", (code) => {
      try {
        const { streams, format } = JSON.parse(output);
        const [v] = streams;
        resolve(
          !error &&
            code === 0 &&
            streams.length === 1 &&
            v.codec_name === "vp9" &&
            v.width === 960 &&
            v.height === 540 &&
            Number(v.nb_read_frames) === 240 &&
            Number(format.duration) === 10,
        );
      } catch {
        resolve(false);
      }
    });
    proc.stdin.end(data);
  });
  if (!ok)
    throw new BadRequestException(
      "Wymagany spot WebM VP9 960×540, 10 s, 240 klatek",
    );
  return data;
}
@Controller("api/v1/campaigns")
@UseGuards(Roles)
export class HouseApi {
  @Get() list(
    @Req() req: Session,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
    @Query("after") after?: string,
  ) {
    return listHouse(...page(offset, limit), undefined, req.tenant, after);
  }
  @Get(":id") get(@Req() req: Session, @Param("id", ParseUUIDPipe) id: string) {
    return getHouse(id, req.tenant);
  }
  @Get(":id/daily/:day")
  daily(
    @Req() req: Session,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("day") day: string,
  ) {
    if (req.actor !== "reviewer") throw new ForbiddenException();
    return withConnection((c) => readDaily(c, id, req.tenant, day));
  }
  @Get(":id/audit")
  audit(@Req() req: Session, @Param("id", ParseUUIDPipe) id: string) {
    if (req.actor !== "reviewer") throw new ForbiddenException();
    return withConnection(async (c) => {
      const owned = await c.execute(
        "select 1 from house_campaign where id=:id and tenant_id=:tenant",
        { id, tenant: req.tenant },
      );
      if (!owned.rows?.length) throw new NotFoundException();
      return readReport(c, id);
    });
  }
  @Get(":id/history") history(
    @Req() req: Session,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
    @Query("after") after?: string,
  ) {
    return listHouse(...page(offset, limit), id, req.tenant, after);
  }
  @Get(":id/spot") async spot(
    @Req() req: Session,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return new StreamableFile(await readSpot(id, req.tenant), {
      type: "video/webm",
    });
  }
  @Post() create(@Req() req: Session, @Body() input: unknown) {
    if (req.actor !== "author") throw new ForbiddenException();
    return createHouse(fields(input), req.principalId, req.tenant);
  }
  @Post(":id/:action") async change(
    @Req() req: Session,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("action") action: string,
    @Headers("if-match") tag: string,
    @Body() input: unknown,
  ) {
    if (!["edit", "spot", "approve", "start", "pause", "end"].includes(action))
      throw new BadRequestException();
    if ((action === "approve") !== (req.actor === "reviewer"))
      throw new ForbiddenException();
    const expected = version(tag);
    const video = action === "spot" ? await checkVideo(input) : undefined;
    return updateHouse(
      id,
      expected,
      (current) => advance(current, action, req.actor, input, req.principalId),
      video,
      req.tenant,
    );
  }
}
