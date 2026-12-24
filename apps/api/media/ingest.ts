import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import db from "oracledb";
import { identify, access, mediaTx } from "./media-auth.js";
import { probe } from "./probe.js";

@Controller("api/v1/media")
export class IngestController {
  @Post("role") role(
    @Headers("authorization") auth: string,
    @Body() input: { enabled: boolean },
  ) {
    const actor = identify(auth);
    if (actor !== "admin") throw new ForbiddenException();
    if (typeof input?.enabled !== "boolean" || Object.keys(input).length !== 1)
      throw new BadRequestException();
    const enabled = Number(input.enabled);
    return mediaTx(async (c) => {
      const r = await c.execute(
        "update media_role set enabled=:enabled,revision=revision+1 where principal='operator'",
        { enabled },
      );
      if (r.rowsAffected !== 1) throw new ServiceUnavailableException();
      await c.execute(
        "insert into media_role_audit(revision,actor,principal,enabled) select revision,:actor,principal,enabled from media_role where principal='operator'",
        { actor },
      );
      return { enabled: input.enabled };
    });
  }
  @Post("ingest") async ingest(
    @Headers("authorization") auth: string,
    @Headers("x-content-sha256") expected: string,
    @Body() data: Buffer,
  ) {
    const actor = identify(auth);
    if (!Buffer.isBuffer(data)) throw new UnsupportedMediaTypeException();
    if (
      !data.length ||
      typeof expected !== "string" ||
      !/^[0-9a-f]{64}$/.test(expected)
    )
      throw new BadRequestException();
    const revision = await mediaTx((c) => access(c, actor));
    const sha256 = createHash("sha256").update(data).digest("hex");
    const result =
      sha256 === expected
        ? await probe(data)
        : { ok: false, reason: "CHECKSUM", durationMs: undefined };
    if (result.reason === "PROBE_UNAVAILABLE")
      throw new ServiceUnavailableException();
    const status = result.ok ? "accepted" : "quarantine";
    const id = createHash("sha256")
      .update(JSON.stringify([actor, sha256, expected]))
      .digest("hex")
      .slice(0, 32);
    return mediaTx(async (c) => {
      // A revoke followed by a re-grant also invalidates a probe already in flight.
      if (
        identify(auth) !== actor ||
        (await access(c, actor, true)) !== revision
      )
        throw new ForbiddenException();
      try {
        await c.execute(
          `insert into media_ingest(ingest_id,actor,role_revision,digest,expected_digest,verdict,reason,duration_ms,source_data)
 values (:id,:actor,:rev,:digest,:expected,:verdict,:reason,:duration,:bytesData)`,
          {
            id,
            actor,
            rev: revision,
            digest: sha256,
            expected,
            verdict: status,
            reason: result.reason,
            duration: result.durationMs ?? null,
            bytesData: { type: db.BLOB, val: data },
          },
        );
      } catch (error) {
        if ((error as db.DBError).errorNum !== 1) throw error;
        const row = (
          await c.execute<[string, string, number | null]>(
            "select verdict,reason,duration_ms from media_ingest where ingest_id=:id and actor=:actor and digest=:digest and expected_digest=:expected",
            { id, actor, digest: sha256, expected },
          )
        ).rows?.[0];
        if (!row) throw error;
        return {
          id,
          status: row[0],
          sha256,
          reason: row[1],
          durationMs: row[2] ?? undefined,
        };
      }
      return {
        id,
        status,
        sha256,
        reason: result.reason,
        durationMs: result.durationMs,
      };
    });
  }
}
