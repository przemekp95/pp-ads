import { recordPlayback } from "./playback-store.js";
import { migratePlayback, unpack } from "./playback-event.js";
import { vastXml } from "../../../packages/contracts/vast.js";
import { groupConfirm } from "./settlement-group.js";
import { enforceLedger } from "./ledger-integrity.js";
import { oracleMillis } from "./clock.js";
import { migrateBalances } from "./balances.js";
import { migrateReporting } from "./reporting.js";
import { migrateLedger, receipt, recordSettlement } from "./ledger.js";
import type { FinalState } from "./reservations.js";
import {
  Body,
  Header,
  Headers,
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
import { commit, transaction, withConnection } from "./db.js";
import { choose, reserve, migrateHolds } from "./reservations.js";

export function migrateDecisions(ledgerStart?: Date) {
  return transaction(async (c) => {
    await c.execute(`create table if not exists ad_choice (
 occurrence varchar2(36) primary key,
 fingerprint varchar2(64) not null,
 outcome varchar2(1000) not null,
 reason varchar2(80) not null,
 created_at timestamp with time zone default systimestamp not null)`);
    await migrateHolds(c);
    await migratePlayback(c);
    await migrateLedger(c);
    await enforceLedger(c, ledgerStart);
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
  target?: FinalState,
) {
  const row = (
    await c.execute<[string, string, string?, string?]>(
      target
        ? `select fingerprint,outcome,h.state,h.campaign_id from ad_choice a
           left join ad_hold h on h.occurrence=a.occurrence where a.occurrence=:id`
        : "select fingerprint,outcome from ad_choice where occurrence=:id",
      { id: context.occurrence },
    )
  ).rows?.[0];
  if (!row) return;
  if (row[0] !== signature) throw new ConflictException();
  const result: Result = JSON.parse(row[1]);
  // Terminal holds never transition again. Only bypass the writer for the
  // same signed occurrence, campaign and committed final state.
  const duplicate = Boolean(
    target && result.fill && row[2] === target && row[3] === result.campaign,
  );
  return { result, duplicate };
}
@Controller("api/v1/decisions")
export class Decisions {
  private settle(signed: Signed, target?: FinalState) {
    const { occurrence } = authenticate(signed);
    if (target === "spent" && process.env.PP_GROUP_CONFIRM === "1") {
      return withConnection(async (c) => {
        const prior = await replay(c, signed, target);
        if (!prior?.result.fill) throw new NotFoundException();
        const campaign = prior.result.campaign;
        if (prior.duplicate)
          return { result: await receipt(c, campaign, occurrence, true) };
        return { campaign };
      }).then(async (data) => {
        if (data.result) return data.result;
        const campaign = data.campaign;
        const duplicate = await groupConfirm(
          withConnection,
          campaign,
          occurrence,
        );
        return withConnection((c) =>
          receipt(c, campaign, occurrence, duplicate),
        );
      });
    }
    return withConnection(async (c) => {
      const prior = await replay(c, signed, target);
      if (!prior?.result.fill) throw new NotFoundException();
      const saved = prior.result;
      if (!target || prior.duplicate)
        return receipt(c, saved.campaign, occurrence, prior.duplicate);
      const duplicate = await recordSettlement(
        c,
        saved.campaign,
        occurrence,
        target,
      );
      // Release the campaign before reading history. If the read fails, the
      // same occurrence replays the committed result without charging again.
      await commit(c);
      return receipt(c, saved.campaign, occurrence, duplicate);
    });
  }
  private playback(input: Signed, expected?: string) {
    const { ticket, event } = unpack(input, expected);
    const { occurrence } = ticket.context;
    return withConnection(async (c) => {
      const prior = await replay(c, ticket);
      if (!prior?.result.fill) throw new NotFoundException();
      const { campaign } = prior.result;
      const result = await recordPlayback(c, campaign, ticket.context, event);
      await commit(c);
      const totals = await receipt(c, campaign, occurrence, result.duplicate);
      return {
        ...totals,
        ...result,
        completed: event.type === "complete" && result.verdict !== "review",
      };
    });
  }
  @Post("events") events(@Body() input: Signed) {
    return this.playback(input);
  }
  @Post("complete") async complete(@Body() signed: Signed) {
    if (signed?.context?.evidence) return this.playback(signed, "complete");
    const { occurrence } = authenticate(signed);
    return transaction(async (c) => {
      const prior = await replay(c, signed, "spent");
      if (!prior?.duplicate) throw new ConflictException();
      await c.execute(
        `begin
       insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
       select 'AdCompleted:'||a.occurrence,h.tenant_id,h.id,a.occurrence,'AdCompleted',${oracleMillis}
       from ad_hold a join house_campaign h on h.id=a.campaign_id where a.occurrence=:occ and a.state='spent';
       exception when dup_val_on_index then null; end;`,
        { occ: occurrence },
      );
      return { completed: true };
    });
  }
  @Post("confirm") confirm(@Body() signed: Signed) {
    if (signed?.context?.evidence) return this.playback(signed, "first-frame");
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
      // One round trip for idempotency, savepoint and database time.
      const { outBinds: initial } = await c.execute<{
        fp: string | null;
        prior: string | null;
        stamp: number;
      }>(
        `begin
        savepoint before_head;
        select ${oracleMillis},a.fingerprint,a.outcome into :stamp,:fp,:prior
        from dual left join ad_choice a on a.occurrence=:occ;
      end;`,
        {
          occ: context.occurrence,
          stamp: { dir: db.BIND_OUT, type: db.NUMBER },
          fp: { dir: db.BIND_OUT, type: db.STRING, maxSize: 64 },
          prior: { dir: db.BIND_OUT, type: db.STRING, maxSize: 4000 },
        },
      );
      if (!initial) throw Error("Missing decision snapshot");
      if (initial.prior !== null) {
        if (initial.fp !== signed.signature) throw new ConflictException();
        return JSON.parse(initial.prior) as Result;
      }
      try {
        const choice = await choose(
          c,
          context,
          initial.stamp,
          signed.signature,
        );
        const { result, reason } = choice;
        authenticate(signed);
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
        authenticate(signed);
        return result;
      } catch (error) {
        if ((error as db.DBError).errorNum !== 1) throw error;
        await c.execute("rollback to before_head");
        const winner = await replay(c, signed);
        if (!winner) throw error;
        return winner.result;
      }
    });
    authenticate(signed);
    return outcome;
  }
  @Post("vast")
  @Header("Content-Type", "application/xml")
  vast(@Body() signed: Signed, @Headers("origin") origin: string) {
    const { occurrence } = authenticate(signed);
    return withConnection(async (c) => {
      const saved = (await replay(c, signed))?.result;
      if (!saved?.fill) throw new NotFoundException();
      authenticate(signed);
      // createHttp has matched Origin and Host to the local listener.
      return vastXml(origin, occurrence, saved);
    });
  }
  @Post("media") media(@Body() signed: Signed) {
    authenticate(signed);
    return withConnection(async (c) => {
      const saved = (await replay(c, signed))?.result;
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
