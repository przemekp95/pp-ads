import { principal } from "./principal.js";
import {
  BadRequestException,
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

type Session = Request & { actor: Actor; principalId: string };
class Roles {
  async canActivate(ctx: ExecutionContext) {
    const request = ctx.switchToHttp().getRequest<Session>();
    const { role, id } = await principal(request.headers.authorization);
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
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
  ) {
    return listHouse(...page(offset, limit));
  }
  @Get(":id") get(@Param("id", ParseUUIDPipe) id: string) {
    return getHouse(id);
  }
  @Get(":id/history") history(
    @Param("id", ParseUUIDPipe) id: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
  ) {
    return listHouse(...page(offset, limit), id);
  }
  @Get(":id/spot") async spot(@Param("id", ParseUUIDPipe) id: string) {
    return new StreamableFile(await readSpot(id), { type: "video/webm" });
  }
  @Post() create(@Req() req: Session, @Body() input: unknown) {
    if (req.actor !== "author") throw new ForbiddenException();
    return createHouse(fields(input), req.principalId);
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
    );
  }
}
