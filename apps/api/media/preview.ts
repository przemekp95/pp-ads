import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
} from "@nestjs/common";
import { identify } from "./media-auth.js";
import { receiveViaHub } from "./hub.js";
@Controller("api/v1/media")
export class PreviewController {
  @Post("preview")
  async preview(
    @Headers("authorization") auth: string,
    @Body()
    input: {
      provider: "A" | "B";
      manifest: unknown;
      files: Record<string, string>;
    },
  ) {
    if (identify(auth) !== "admin" || process.env.PP_PROFILE !== "local")
      throw new ForbiddenException();
    try {
      const files = new Map(
        Object.entries(input.files).map(
          ([id, data]) => [id, Buffer.from(data, "base64")] as const,
        ),
      );
      return await receiveViaHub(
        input.provider,
        "pp",
        JSON.stringify(input.manifest),
        files,
      );
    } catch {
      throw new BadRequestException(
        "Nie potwierdzono zgodności paczki z Hubem",
      );
    }
  }
}
