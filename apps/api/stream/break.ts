import { randomUUID } from "node:crypto";
import { BadRequestException, Body, Controller, Post } from "@nestjs/common";
import { sign } from "../../../packages/contracts/sign.js";

@Controller("api/v1/stream")
export class BreakIssuer {
  @Post("break") issue(@Body() body: { vp9: boolean }) {
    if (
      process.env.PP_PROFILE !== "local" ||
      typeof body?.vp9 !== "boolean" ||
      Object.keys(body).length !== 1
    )
      throw new BadRequestException();
    // Each playback is a separate local session. Only this synthetic asset is cleared.
    return sign(
      {
        publisher: "PP Stream",
        session: randomUUID(),
        occurrence: randomUUID(),
        content: "orbita",
        category: "science",
        placement: "pre-roll",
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
