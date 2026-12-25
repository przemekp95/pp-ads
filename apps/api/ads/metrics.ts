import { duration } from "../../../packages/contracts/duration.js";

export const checkout = duration("pp_ads_checkout");
// Includes network and database execution as well as row-lock contention.
export const campaignLock = duration("pp_ads_campaign_lock");
export const reportDuration = duration("pp_ads_report_refresh");
export const commitTime = duration("pp_ads_commit");
