import type { Settings } from "../../../packages/contracts/index.js";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  NotFoundException,
} from "@nestjs/common";
import { transaction } from "./db.js";
import type { Connection } from "oracledb";
export const defaults = { budget: 40000, cpm: 2000, cap: 1 };
export async function migrate() {
  await transaction(async (c) => {
    await c.execute(
      "create table if not exists campaign (id number primary key, budget number(12) not null, cpm number(8) not null, cap number(4) not null)",
    );
    await c.execute(
      "merge into campaign s using (select 1 v from dual) d on (s.id=d.v) when not matched then insert values(1,:budget,:cpm,:cap)",
      defaults,
    );
  });
}
export async function current(c: Connection) {
  const row = (
    await c.execute<[number, number, number]>(
      "select budget,cpm,cap from campaign where id=1 for update",
    )
  ).rows?.[0];
  if (!row) throw Error("Missing campaign");
  const [budget, cpm, cap] = row;
  return { budget, cpm, cap };
}
@Controller("api")
export class Campaign {
  @Get("campaign") get() {
    return transaction(current);
  }
  @Post("campaign") save(@Body() data: Settings) {
    const { budget, cpm, cap } = data ?? {};
    if (
      ![budget, cpm, cap].every((n) => Number.isSafeInteger(n) && n > 0) ||
      budget > 1e10 ||
      budget % 10000 ||
      cpm > 1000000 ||
      cap > 100 ||
      budget < cpm * 10
    )
      throw new BadRequestException();
    return transaction(async (c) => {
      await current(c);
      if (
        (
          await c.execute(
            "select 1 from impressions where charged is not null or expires>systimestamp fetch first 1 row only",
          )
        ).rows?.length
      )
        throw new BadRequestException("Zresetuj demo przed zmianą ustawień");
      await c.execute(
        "update campaign set budget=:budget,cpm=:cpm,cap=:cap where id=1",
        { budget, cpm, cap },
      );
      return current(c);
    });
  }
  @Post("reset") reset() {
    if (process.env.PP_PROFILE !== "local") throw new NotFoundException();
    return transaction(async (c) => {
      await current(c);
      await c.execute("delete from impressions");
      await c.execute(
        "update campaign set budget=:budget,cpm=:cpm,cap=:cap where id=1",
        defaults,
      );
      return current(c);
    });
  }
}
