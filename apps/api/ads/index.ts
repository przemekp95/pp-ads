import { Decisions } from "./decisions.js";
export { migrateDecisions } from "./decisions.js";
import { HouseApi } from "./house.js";
export { migrateHouse } from "./house-store.js";
import { Module } from "@nestjs/common";
import { Ads } from "./ads.js";
import { Campaign } from "./campaign.js";
export { connect, health } from "./db.js";
export { migrate } from "./campaign.js";
export { migrateAds } from "./ads.js";
@Module({ controllers: [Campaign, Ads, HouseApi, Decisions] })
export class AdsModule {}
