import type { Response } from "express";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import { isFill, type Signed } from "../../../packages/contracts/break.js";
import { BreakIssuer } from "./break.js";
import {
  createHlsFilm,
  createHlsSpot,
  createAdaptiveHls,
  getSegment,
  signTimeline,
  verifyTimeline,
} from "./hls.js";
import { resumes, browserId } from "./ssai-resume.js";
import { boundedBody, callAds } from "./ads-client.js";

async function release(signed: Signed) {
  try {
    const response = await callAds("/release", signed);
    await response.body?.cancel();
  } catch {
    /* Oracle expires disconnected holds. */
  }
}

async function readSpot(signed: Signed) {
  const media = await callAds("/media", signed);
  if (
    !media.ok ||
    media.headers.get("content-type")?.split(";")[0] !== "video/webm"
  ) {
    await media.body?.cancel();
    throw new NotFoundException();
  }
  return boundedBody(media, 10 * 1024 * 1024);
}
const hlsType = "application/vnd.apple.mpegurl";

function requireSsai() {
  if (process.env.PP_PROFILE !== "local") throw new BadRequestException();
  if (process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL === "1")
    throw new ForbiddenException();
}

@Controller()
export class SessionController {
  @Get(["hls/:name", "cmaf/:name"])
  segment(@Param("name") name: string) {
    const part = getSegment(name);
    if (!part) throw new NotFoundException();
    const type = name.endsWith(".m3u8")
      ? hlsType
      : name.endsWith(".vtt")
        ? "text/vtt"
        : name.endsWith(".ts")
          ? "video/mp2t"
          : "video/mp4";
    return new StreamableFile(part, { type });
  }
  @Get("api/v1/stream/film.m3u8")
  @Header("Content-Type", hlsType)
  film() {
    if (process.env.PP_PROFILE !== "local") throw new NotFoundException();
    return createHlsFilm();
  }
  @Post("api/v1/stream/spot")
  async spot(@Body() signed: Signed) {
    if (process.env.PP_PROFILE !== "local") throw new NotFoundException();
    return { playlist: await createHlsSpot(await readSpot(signed)) };
  }
  @Post("api/v1/stream/verify")
  verify(@Body() input: Parameters<typeof verifyTimeline>[0]) {
    requireSsai();
    if (!verifyTimeline(input)) throw new BadRequestException();
    return { valid: true };
  }
  @Post("api/v1/stream/restore")
  restore(@Body() input: unknown, @Headers("cookie") cookie?: string) {
    requireSsai();
    const result = resumes.take(input, browserId(cookie));
    if (!result) throw new NotFoundException();
    return result;
  }
  @Post("api/v1/stream/hls")
  async assemble(
    @Body() input: unknown,
    @Res({ passthrough: true }) response?: Response,
    @Headers("x-pp-resume") resume?: string,
    @Headers("cookie") cookie?: string,
  ) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length
    )
      throw new BadRequestException();
    requireSsai();
    const session = randomUUID();
    const positions = ["pre", "mid", "post"] as const;
    const spots: Partial<Record<(typeof positions)[number], Buffer>> = {};
    const holds = new Map<string, Signed>();
    const startedAt = Date.now();
    const requireConnection = () => {
      if (response?.destroyed) throw new ServiceUnavailableException();
    };
    let inserted = 0;
    try {
      await createHlsFilm();
      for (const position of positions) {
        requireConnection();
        const offsetSeconds = { pre: 0, mid: 6, post: 12 }[position] + inserted;
        const signed = new BreakIssuer().issueSsai({
          session,
          placement: position + "-roll",
          startedAt,
          offsetSeconds,
        });
        try {
          const decision = await callAds("", signed);
          if (!decision.ok) {
            await decision.body?.cancel();
            continue;
          }
          const result = JSON.parse(
            (await boundedBody(decision, 65536)).toString(),
          );
          if (!isFill(result)) continue;
          holds.set(position, signed);
          requireConnection();
          const input = await readSpot(signed);
          requireConnection();
          // Only a validated, complete 10 s asset extends subsequent holds.
          await createHlsSpot(input);
          spots[position] = input;
          inserted += 10;
        } catch {
          if (holds.delete(position)) await release(signed);
        }
      }
      requireConnection();
      const result = await createAdaptiveHls(spots);
      const timeline = {
        session,
        startedAt,
        playlist: result.playlist,
        breaks: result.breaks.map((b) => ({
          ...b,
          signed: holds.get(b.position),
        })),
      };
      const signature = signTimeline(timeline);
      requireConnection();
      // Nest serializes after the controller returns. Retain the delivery set
      // until the transport reports a completed write or a premature close.
      const delivered: Signed[] = [];
      response?.once("close", () => {
        if (!response.writableFinished)
          for (const signed of delivered) void release(signed);
      });
      for (const b of result.breaks) {
        const signed = holds.get(b.position);
        if (signed) delivered.push(signed);
        holds.delete(b.position);
      }
      const resultSigned = { ...timeline, signature };
      if (response && resume === "1") {
        const browser = browserId(cookie) ?? randomUUID();
        const nonce = resumes.save(resultSigned, browser);
        if (nonce) {
          response.cookie("pp_ssai", browser, {
            httpOnly: true,
            sameSite: "strict",
            path: "/api/v1/stream",
          });
          response.setHeader("x-pp-resume", nonce);
        }
      }
      return resultSigned;
    } finally {
      await Promise.all([...holds.values()].map(release));
    }
  }
}
