import type { Decision } from "../../../packages/contracts/index.js";
import { quote } from "./quote.js";
import {
  Get,
  Param,
  Body,
  Controller,
  Post,
  BadRequestException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { current } from "./campaign.js";
import { transaction } from "./db.js";
export function migrateAds() {
  return transaction(async (c) => {
    await c.execute(`create table if not exists impressions (
 token varchar2(36) primary key, viewer varchar2(1) not null, cost number not null,
 expires timestamp with time zone not null, charged timestamp with time zone,
 retries number default 0 not null)`);
  });
}
function vast(token: string | null) {
  const base =
    process.env.PP_SERVICE === "ads"
      ? "http://127.0.0.1:4321"
      : "http://127.0.0.1:4317";
  return `<VAST version="4.3">
<Ad id="1"><InLine>
<AdSystem version="1">PP Ads</AdSystem><AdTitle>PP Solutions</AdTitle>
<Impression>${token === null ? "[redacted]" : `${base}/api/impression/${token}`}</Impression>
<AdServingId>${token ?? "[redacted]"}</AdServingId>
<Creatives><Creative><UniversalAdId idRegistry="unknown">unknown</UniversalAdId>
<Linear><Duration>00:00:10</Duration><MediaFiles>
<MediaFile delivery="progressive" type="video/webm" width="960" height="540">${token === null ? "[redacted]" : `${base}/media/spot.webm`}</MediaFile>
</MediaFiles></Linear></Creative></Creatives>
</InLine></Ad></VAST>`;
}
@Controller("api")
export class Ads {
  @Get("report") report() {
    return transaction(async (c) => {
      const r = await c.execute<
        [number, number, number, number]
      >(`select count(charged),
 nvl(sum(case when charged is not null then cost end),0),
 nvl(sum(retries),0),
 nvl(sum(case when charged is null and expires>systimestamp then cost end),0)
 from impressions`);
      const totals = r.rows?.[0];
      if (!totals) throw Error("Missing aggregate");
      const [count, spent, retries, reserved] = totals;
      return { count, spent, retries, reserved };
    });
  }
  @Post("impression/:token") record(@Param("token") token: string) {
    return transaction(async (c) => {
      await current(c);
      const debit = await c.execute(
        "update impressions set charged=systimestamp where token=:token and charged is null and expires>systimestamp",
        { token },
      );
      if (debit.rowsAffected) return { duplicate: false };
      const retry = await c.execute(
        "update impressions set retries=retries+1 where token=:token and charged is not null",
        { token },
      );
      if (!retry.rowsAffected)
        throw new BadRequestException("Unknown or expired reservation");
      return { duplicate: true };
    });
  }
  @Post("decision") decide(@Body("viewer") viewer: string): Promise<Decision> {
    if (typeof viewer !== "string" || !["A", "B", "C"].includes(viewer))
      throw new BadRequestException();
    return transaction(async (c) => {
      const { budget, cpm, cap } = await current(c);
      const result = await c.execute<[number, number]>(
        `select nvl(sum(cost),0),count(case when viewer=:viewer then 1 end) from impressions where charged is not null or expires>systimestamp`,
        { viewer },
      );
      const totals = result.rows?.[0];
      if (!totals) throw Error("Missing aggregate");
      const resultQuote = quote({ budget, cpm, cap }, totals[0], totals[1]);
      if (resultQuote.reason) return resultQuote;
      const { cost } = resultQuote;
      const token = randomUUID();
      await c.execute(
        "insert into impressions(token,viewer,cost,expires) values(:token,:viewer,:cost,systimestamp+interval '30' second)",
        { token, viewer, cost },
      );
      return { xml: vast(token) };
    });
  }
}

export function vastSummary() {
  const xml = vast(null);
  return {
    xml,
    duration: /<Duration>([0-9:]+)<\/Duration>/.exec(xml)?.[1],
    creatives: xml.match(/<Creative>/g)?.length,
  };
}
