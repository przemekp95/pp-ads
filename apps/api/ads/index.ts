import { scanMetrics } from "./candidate-scan.js";
export { startEvents } from "./events.js";
import { eventMetrics as outboxMetrics } from "./event-monitor.js";
export async function eventMetrics() {
  return (await outboxMetrics()) + scanMetrics();
}
import { EventPanelController } from "./event-panel.js";
import { Federation } from "./federation.js";
import { Decisions } from "./decisions.js";
export { migrateDecisions } from "./decisions.js";
import { HouseApi } from "./house.js";
export { migrateHouse } from "./house-store.js";
import { Module } from "@nestjs/common";
import { Ads } from "./ads.js";
import { Campaign } from "./campaign.js";
export { connect, health, closeAdsPool } from "./db.js";
export { migrate } from "./campaign.js";
export { migrateAds } from "./ads.js";
@Module({
  controllers: [
    Campaign,
    Ads,
    HouseApi,
    Decisions,
    Federation,
    EventPanelController,
  ],
})
export class AdsModule {}
export { expireReservations, startExpiry } from "./expiry.js";
export { startReporting } from "./reporting.js";
export { vastSummary } from "./ads.js";
