import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  NotFoundException,
  Post,
  StreamableFile,
} from "@nestjs/common";
import db from "oracledb";
import type {
  BreakContext,
  Outcome,
  Result,
  Signed,
} from "../../../packages/contracts/break.js";
import { verify } from "../../../packages/contracts/sign.js";
import { transaction } from "./db.js";
import { rank } from "./rank.js";

export function migrateDecisions() {
  return transaction(async (c) => {
    await c.execute(`create table if not exists ad_choice (
 occurrence varchar2(36) primary key,
 fingerprint varchar2(64) not null,
 outcome varchar2(1000) not null,
 reason varchar2(80) not null,
 created_at timestamp with time zone default systimestamp not null)`);
  });
}

function authenticate(signed: Signed) {
  try {
    return verify(signed, process.env.ISSUER_KEY, Date.now());
  } catch {
    throw new ForbiddenException();
  }
}
async function replay(
  c: db.Connection,
  { context, signature }: Signed,
): Promise<Result | undefined> {
  const row = (
    await c.execute<[string, string]>(
      "select fingerprint,outcome from ad_choice where occurrence=:id",
      { id: context.occurrence },
    )
  ).rows?.[0];
  if (!row) return;
  if (row[0] !== signature) throw new ConflictException();
  return JSON.parse(row[1]);
}
async function choose(
  c: db.Connection,
  context: BreakContext,
): Promise<Outcome> {
  // This preview never charges. A1.3 owns reservations and the live balance.
  const rows =
    (
      await c.execute<[string]>(
        `select r.payload from house_campaign h join house_revision r
 on r.campaign_id=h.id and r.version=h.version
 where json_value(r.payload,'$.status')='running'
 order by h.id fetch first 501 rows only`,
        {},
        { fetchInfo: { PAYLOAD: { type: db.STRING } } },
      )
    ).rows ?? [];
  if (rows.length > 500)
    return { result: { fill: false }, reason: "preview_capacity" };
  return rank(
    context,
    rows.map(([payload]) => ({
      house: JSON.parse(payload),
      spent: 0,
      dailySpent: 0,
      contacts: 0,
    })),
    Date.now(),
  );
}
@Controller("api/v1/decisions")
export class Decisions {
  @Post() select(@Body() signed: Signed) {
    const context = authenticate(signed);
    return transaction(async (c) => {
      const cached = await replay(c, signed);
      if (cached) return cached;
      const { result, reason } = await choose(c, context);
      authenticate(signed);
      try {
        await c.execute(
          "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:id,:fp,:outcome,:reason)",
          {
            id: context.occurrence,
            fp: signed.signature,
            outcome: JSON.stringify(result),
            reason,
          },
        );
        return result;
      } catch (error) {
        if ((error as db.DBError).errorNum !== 1) throw error;
        const winner = await replay(c, signed);
        if (!winner) throw error;
        return winner;
      }
    });
  }
  @Post("media") media(@Body() signed: Signed) {
    authenticate(signed);
    return transaction(async (c) => {
      const saved = await replay(c, signed);
      if (!saved?.fill) throw new NotFoundException();
      const row = (
        await c.execute<[Buffer]>(
          "select video from house_spot where id=:id",
          { id: saved.spot },
          { fetchInfo: { VIDEO: { type: db.BUFFER } } },
        )
      ).rows?.[0];
      if (!row) throw new NotFoundException();
      return new StreamableFile(row[0], { type: "video/webm" });
    });
  }
}
