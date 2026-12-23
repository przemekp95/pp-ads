import {
  Controller,
  UnauthorizedException,
  HttpCode,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request } from "express";
import { createHash } from "node:crypto";
import db from "oracledb";
import { localOracle } from "../../../packages/contracts/local-oracle.js";
import { authenticate } from "./webhook-auth.js";
import { applyHook, oracleHook } from "./webhook-store.js";

@Controller("api/v1/hooks")
export class WebhookController {
  @Post(":source")
  @HttpCode(200)
  async receive(
    @Param("source") source: string,
    @Req() req: RawBodyRequest<Request>,
  ) {
    const key =
      source === "A" ? process.env.HOOK_A_KEY : process.env.HOOK_B_KEY;
    const event = authenticate(source, req, key, Math.floor(Date.now() / 1000));
    if (!req.rawBody) throw new UnauthorizedException();
    const digest = createHash("sha256").update(req.rawBody).digest("hex");
    const c = await db.getConnection({
      user: "PP_STREAM",
      password: process.env.STREAM_PASS,
      connectString: localOracle(process.env.PP_DB_CONNECT),
    });
    try {
      const outcome = await applyHook(oracleHook(c, source, event, digest));
      return { source, ...event, outcome };
    } finally {
      // Closing a standalone connection rolls back any uncommitted transaction.
      await c.close();
    }
  }
}
