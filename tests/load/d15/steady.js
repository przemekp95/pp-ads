import exec from "k6/execution";
import { settle } from "./settle-cycle.js";
import { options as base } from "./endurance.js";
const rate = Number(__ENV.RATE),
  seconds = Number(__ENV.SECONDS_TEST);
if (
  __ENV.PP_STEADY !== "dual-local" ||
  ![500, 550, 600].includes(rate) ||
  ![0, 10, 60, 900, 3600].includes(seconds)
)
  throw Error("Invalid disposable dual profile");
const smoke = {
  executor: "per-vu-iterations",
  vus: 500,
  iterations: 1,
  maxDuration: "15s",
};
export const options = {
  ...base,
  scenarios: {
    pairs: seconds
      ? {
          ...base.scenarios.pairs,
          rate,
          duration: seconds + "s",
          preAllocatedVUs: Number(__ENV.PP_STEADY_VUS),
        }
      : smoke,
  },
  thresholds: {
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    ...(seconds ? { dropped_iterations: ["count==0"] } : {}),
    decision_ms: ["p(95)<=150", "p(99)<=300", "max<=400"],
  },
};
export default function () {
  settle(
    seconds
      ? ["pre-roll", "mid-roll", "post-roll"][exec.scenario.iterationInTest % 3]
      : "pre-roll",
  );
}
