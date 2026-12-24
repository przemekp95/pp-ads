import { migrateBalances } from "./balances.js";
import { migrateReporting } from "./reporting.js";
import { migrateLedger, receipt, recordSettlement } from "./ledger.js";
import type { FinalState } from "./reservations.js";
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
import type { Result, Signed } from "../../../packages/contracts/break.js";
import { verify } from "../../../packages/contracts/sign.js";
import { transaction, withConnection } from "./db.js";
import { choose, reserve, migrateHolds } from "./reservations.js";

export function migrateDecisions() {
  return transaction(async (c) => {
    await c.execute(`create table if not exists ad_choice (
 occurrence varchar2(36) primary key,
 fingerprint varchar2(64) not null,
 outcome varchar2(1000) not null,
 reason varchar2(80) not null,
 created_at timestamp with time zone default systimestamp not null)`);
    await migrateHolds(c);
    await migrateLedger(c);
    await migrateReporting(c);
    await migrateBalances(c);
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
@Controller("api/v1/decisions")
export class Decisions {
  private settle(signed: Signed, target?: FinalState) {
    const { occurrence } = authenticate(signed);
    return withConnection(async (c) => {
      const saved = await replay(c, signed);
      if (!saved?.fill) throw new NotFoundException();
      if (!target) return receipt(c, saved.campaign, occurrence);
      const duplicate = await recordSettlement(
        c,
        saved.campaign,
        occurrence,
        target,
      );
      // Release the campaign before reading history. If the read fails, the
      // same occurrence replays the committed result without charging again.
      await c.commit();
      return receipt(c, saved.campaign, occurrence, duplicate);
    });
  }
  @Post("confirm") confirm(@Body() signed: Signed) {
    return this.settle(signed, "spent");
  }
  @Post("release") release(@Body() signed: Signed) {
    return this.settle(signed, "released");
  }
  @Post("report") report(@Body() signed: Signed) {
    return this.settle(signed);
  }
  @Post() async select(@Body() signed: Signed) {
    const context = authenticate(signed);
    const outcome = await transaction(async (c) => {
      const cached = await replay(c, signed);
      if (cached) return cached;
      const choice = await choose(c, context);
      const { result, reason } = choice;
      authenticate(signed);
      try {
        if (result.fill) await reserve(c, context, choice, signed.signature);
        else
          await c.execute(
            "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:id,:fp,:outcome,:reason)",
            {
              id: context.occurrence,
              fp: signed.signature,
              outcome: JSON.stringify(result),
              reason,
            },
          );
      } catch (error) {
        if ((error as db.DBError).errorNum !== 1) throw error;
        const winner = await replay(c, signed);
        if (!winner) throw error;
        return winner;
      }
      authenticate(signed);
      return result;
    });
    authenticate(signed);
    return outcome;
  }
  @Post("media") media(@Body() signed: Signed) {
    authenticate(signed);
    return withConnection(async (c) => {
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
      authenticate(signed);
      return new StreamableFile(row[0], { type: "video/webm" });
    });
  }
}
