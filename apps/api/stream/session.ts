import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  StreamableFile,
} from "@nestjs/common";
import { isFill, type Signed } from "../../../packages/contracts/break.js";
import { BreakIssuer } from "./break.js";
import { createHls, getSegment } from "./hls.js";
import { boundedBody, callAds } from "./ads-client.js";

async function release(signed: Signed) {
  try {
    const response = await callAds("/release", signed);
    await response.body?.cancel();
  } catch {
    /* Oracle expires disconnected holds. */
  }
}

@Controller()
export class SessionController {
  @Get("hls/:name")
  segment(@Param("name") name: string) {
    const part = getSegment(name);
    if (!part) throw new NotFoundException();
    return new StreamableFile(part, { type: "video/mp2t" });
  }
  @Post("api/v1/stream/hls")
  async assemble(@Body() input: unknown) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length ||
      process.env.PP_PROFILE !== "local"
    )
      throw new BadRequestException();
    const session = randomUUID();
    const positions = ["pre", "mid", "post"] as const;
    const spots: Partial<Record<(typeof positions)[number], Buffer>> = {};
    const holds = new Map<string, Signed>();
    try {
      await Promise.all(
        positions.map(async (position) => {
          const signed = new BreakIssuer().issue({
            vp9: true,
            session,
            placement: position + "-roll",
          });
          try {
            const decision = await callAds("", signed);
            if (!decision.ok) {
              await decision.body?.cancel();
              return;
            }
            const result = JSON.parse(
              (await boundedBody(decision, 65536)).toString(),
            );
            if (!isFill(result)) return;
            holds.set(position, signed);
            const media = await callAds("/media", signed);
            if (
              !media.ok ||
              media.headers.get("content-type")?.split(";")[0] !== "video/webm"
            ) {
              await media.body?.cancel();
              return;
            }
            spots[position] = await boundedBody(media, 10 * 1024 * 1024);
          } catch {
            /* Playback proceeds without unavailable advertisements. */
          }
        }),
      );
      const { playlist, breaks } = await createHls(spots);
      return {
        playlist,
        breaks: breaks.map((b) => {
          const signed = holds.get(b.position);
          holds.delete(b.position);
          return { ...b, signed };
        }),
      };
    } finally {
      await Promise.all([...holds.values()].map(release));
    }
  }
}
