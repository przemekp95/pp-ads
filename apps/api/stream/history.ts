import { ViewerJournal } from "./viewer-journal.js";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import type db from "oracledb";

// The loopback demo has one synthetic viewer. Never accept an Ads identity.
function checkTitle(title: string) {
  if (process.env.PP_PROFILE !== "local" || process.env.PP_BIND_POD === "1")
    throw new NotFoundException();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(title)) throw new BadRequestException();
}
type Change =
  | { revision: number; positionMs: number; device: string }
  | { revision: number; positionMs: null };
function change(input: unknown): Change {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new BadRequestException();
  const { revision, positionMs, device } = input as Record<string, unknown>;
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision >= 999999999999999
  )
    throw new BadRequestException();
  if (positionMs === null && Object.keys(input).length === 2)
    return { revision, positionMs };
  if (
    Object.keys(input).length !== 3 ||
    typeof positionMs !== "number" ||
    !Number.isSafeInteger(positionMs) ||
    positionMs < 0 ||
    positionMs > 9999999999 ||
    typeof device !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      device,
    )
  )
    throw new BadRequestException();
  return { revision, positionMs, device };
}

@Controller("api/v1/stream/history")
export class HistoryController {
  constructor(
    @Inject("HISTORY_CONNECTION")
    private readonly acquire: () => Promise<db.Connection>,
  ) {}
  private readonly journal = new ViewerJournal();
  async onModuleInit() {
    if (this.journal.path !== undefined) await this.recover(false);
  }
  @Post("privacy/withdraw")
  async withdraw() {
    if (this.journal.path === undefined) throw new NotFoundException();
    await this.recover(true);
    return { withdrawn: true };
  }
  private recover(withdraw: boolean) {
    checkTitle("privacy");
    return this.journal.run(async (state) => {
      if (!state) throw new NotFoundException();
      if (withdraw) {
        this.journal.withdraw();
        state = { withdrawn: true, floors: {} };
      }
      const c = await this.acquire();
      try {
        await this.journal.recover(c, state);
      } finally {
        await c.close();
      }
    });
  }
  @Get(":title")
  async read(@Param("title") title: string) {
    checkTitle(title);
    return this.journal.access(async (state) => {
      const c = await this.acquire();
      try {
        await this.journal.protect(c, state, title);
        const row = (
          await c.execute<[number, number | null]>(
            "select revision_no,position_ms from stream_history where title_id=:title",
            { title },
          )
        ).rows?.[0];
        return {
          ...(state ? { canWithdraw: true } : {}),
          revision: row?.[0] ?? 0,
          positionMs: row?.[1] ?? null,
        };
      } finally {
        await c.close();
      }
    });
  }
  @Post(":title")
  async save(@Param("title") title: string, @Body() input: unknown) {
    checkTitle(title);
    const update = change(input);
    const { revision, positionMs } = update;
    const values = {
      title,
      ms: positionMs,
      deviceId: update.positionMs === null ? null : update.device,
    };
    return this.journal.access(async (state) => {
      const c = await this.acquire();
      try {
        await this.journal.protect(c, state, title, revision);
        // Keep a revision fence even for deletion of a never-saved title.
        const stamp =
          "case when :ms is not null then sys_extract_utc(systimestamp) end";
        if (revision === 0) {
          try {
            await c.execute(
              `insert into stream_history(title_id,revision_no,position_ms,device_id,changed_utc)
 values(:title,1,:ms,:deviceId,${stamp})`,
              values,
            );
          } catch (error) {
            if ((error as db.DBError).errorNum === 1)
              throw new ConflictException();
            throw error;
          }
        } else {
          const result = await c.execute(
            `update stream_history set revision_no=revision_no+1,position_ms=:ms,device_id=:deviceId,changed_utc=${stamp}
 where title_id=:title and revision_no=:revision`,
            { ...values, revision },
          );
          if (result.rowsAffected !== 1) throw new ConflictException();
        }
        if (positionMs === null) this.journal.erase(state, title, revision + 1);
        await c.commit();
        return { revision: revision + 1, positionMs };
      } finally {
        await c.close();
      }
    });
  }
}
