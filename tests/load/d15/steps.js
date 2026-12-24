import cycle, { options as base } from "./endurance.js";
const rate = Number(__ENV.PP_RATE);
if (
  String(rate) !== __ENV.PP_RATE ||
  (![1, 2, 4, 8, 12, 16, 24, 32, 48, 64].includes(rate) &&
    !(Number.isInteger(rate) && rate > 64 && rate <= 500))
)
  throw Error("Unsupported step");
const vus = __ENV.PP_VUS ?? "24";
if (!["24", "64"].includes(vus)) throw Error("Unsupported VU count");
export const options = {
  ...base,
  scenarios: {
    pairs: {
      ...base.scenarios.pairs,
      rate,
      duration: "30s",
      preAllocatedVUs: Number(vus),
    },
  },
};
export default cycle;
