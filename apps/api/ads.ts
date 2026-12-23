import { Body, Controller, Post, BadRequestException } from "@nestjs/common";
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
function vast(token: string) {
  const base = "http://127.0.0.1:4317";
  return `<VAST version="4.3">
<Ad id="1"><InLine>
<AdSystem version="1">PP Ads</AdSystem><AdTitle>PP Solutions</AdTitle>
<Impression>${base}/api/impression/${token}</Impression>
<AdServingId>${token}</AdServingId>
<Creatives><Creative><UniversalAdId idRegistry="unknown">unknown</UniversalAdId>
<Linear><Duration>00:00:10</Duration><MediaFiles>
<MediaFile delivery="progressive" type="video/webm" width="960" height="540">${base}/media/spot.webm</MediaFile>
</MediaFiles></Linear></Creative></Creatives>
</InLine></Ad></VAST>`;
}
@Controller("api")
export class Ads {
  @Post("decision") decide(@Body("viewer") viewer: string) {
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
      if (totals[1] >= cap) return { reason: "Limit sesji" };
      const cost = cpm * 10;
      if (totals[0] + cost > budget) return { reason: "Brak budżetu" };
      const token = randomUUID();
      await c.execute(
        "insert into impressions(token,viewer,cost,expires) values(:token,:viewer,:cost,systimestamp+interval '30' second)",
        { token, viewer, cost },
      );
      return { xml: vast(token) };
    });
  }
}
