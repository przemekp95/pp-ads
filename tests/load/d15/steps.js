import cycle, { options as base } from "./endurance.js";
const rate = Number(__ENV.PP_RATE);
if (![1, 2, 4, 8, 12, 16, 24, 32, 48, 64].includes(rate))
  throw Error("Unsupported step");
export const options = {
  ...base,
  scenarios: {
    pairs: {
      ...base.scenarios.pairs,
      rate,
      duration: "30s",
      preAllocatedVUs: 24,
    },
  },
};
export default cycle;
