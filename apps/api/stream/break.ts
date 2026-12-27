import { vmapXml } from "../../../packages/contracts/vast.js";
import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Post,
} from "@nestjs/common";
import { sign } from "../../../packages/contracts/sign.js";

@Controller("api/v1/stream")
export class BreakIssuer {
  @Get("vmap")
  @Header("Content-Type", "application/xml")
  schedule() {
    return vmapXml(45, 90);
  }

  @Post("break") issue(
    @Body() body: { vp9: boolean; placement?: string; session?: string },
  ) {
    if (
      process.env.PP_PROFILE !== "local" ||
      typeof body?.vp9 !== "boolean" ||
      (body.session !== undefined &&
        (typeof body.session !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            body.session,
          ))) ||
      Object.keys(body).some(
        (k) => k !== "vp9" && k !== "placement" && k !== "session",
      ) ||
      (body.placement !== undefined &&
        !["pre-roll", "mid-roll", "post-roll"].includes(body.placement))
    )
      throw new BadRequestException();
    // Each playback is a separate local session. Only this synthetic asset is cleared.
    return sign(
      {
        publisher: "PP Stream",
        session: body.session ?? randomUUID(),
        occurrence: randomUUID(),
        content: "orbita",
        category: "science",
        placement: body.placement ?? "pre-roll",
        rights: true,
        scope: "session",
        codecs: body.vp9 ? ["vp9"] : [],
        maxSeconds: 10,
        expires: Date.now() + 60000,
      },
      process.env.ISSUER_KEY,
    );
  }
}
