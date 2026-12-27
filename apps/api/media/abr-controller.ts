import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import db from "oracledb";
import { identify, mediaTx } from "./media-auth.js";
import { enqueueAbr } from "./abr.js";
@Controller("api/v1/media")
export class AbrController {
  @Post("abr")
  async start(
    @Headers("authorization") auth: string,
    @Body() input: { id: string },
  ) {
    if (identify(auth) !== "admin") throw new ForbiddenException();
    if (typeof input?.id !== "string" || !/^[a-f0-9]{32}$/.test(input.id))
      throw new BadRequestException();
    const row = await mediaTx(
      async (c) =>
        (
          await c.execute<[string, Buffer]>(
            "select digest,source_data from media_ingest where ingest_id=:id and verdict='accepted' and expected_digest=digest",
            { id: input.id },
            { fetchInfo: { SOURCE_DATA: { type: db.BUFFER } } },
          )
        ).rows?.[0],
    );
    if (!row) throw new ConflictException();
    try {
      const { files, ...report } = await enqueueAbr(...row);
      return {
        ...report,
        encrypted: Boolean(process.env.SHAKA_PACKAGER),
        objectCount: Object.keys(files).length,
      };
    } catch {
      throw new ServiceUnavailableException("ABR_UNAVAILABLE");
    }
  }
}
