import { sleep } from "k6";
import { options as base } from "./endurance.js";
import { settle } from "./settle-cycle.js";

// Pair with settle.jmx on the same isolated loopback forwards.
if (
  __ENV.PP_PROOF !== "1" ||
  __ENV.PP_DISPOSABLE !== "pp-hpa" ||
  __ENV.PP_WINDOW !== "10s" ||
  __ENV.PP_MIX !== "single" ||
  __ENV.PP_RAMP !== "1"
)
  throw Error("Expected loopback comparison");
export const options = {
  ...base,
  thresholds: {
    ...base.thresholds,
    confirmed: ["count==40"],
    deduped: ["count==40"],
    iterations: ["count==40"],
  },
  scenarios: {
    pairs: {
      executor: "shared-iterations",
      vus: 1,
      iterations: 40,
      maxDuration: "15s",
    },
  },
};
let start;
export default function () {
  start ??= Date.now();
  settle();
  const remaining = start + (__ITER + 1) * 250 - Date.now();
  if (remaining > 0) sleep(remaining / 1000);
}
