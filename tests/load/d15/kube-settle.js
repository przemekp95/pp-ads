import exec from "k6/execution";
import { settle } from "./settle-cycle.js";
import { options as steps } from "./kube-steps.js";

const ramp = __ENV.PP_RAMP === "1";
const mix = __ENV.PP_MIX ?? "single";
if (mix !== "single" && (!ramp || mix !== "three"))
  throw Error("Three placements require a disposable ramp");
const headroom = __ENV.PP_HEADROOM ?? "0";
if (
  headroom !== "0" &&
  (headroom !== "1" || mix !== "three" || __ENV.PP_VUS !== "64")
)
  throw Error("Headroom requires the 64 VU three-placement ramp");
const placements = ["pre-roll", "mid-roll", "post-roll"];
const allowed = ramp
  ? __ENV.PP_WINDOW === "10s" && ["24", "64"].includes(__ENV.PP_VUS)
  : __ENV.PP_VUS === "24" &&
    ((__ENV.PP_RATE === "4" && __ENV.PP_WINDOW === "10s") ||
      (__ENV.PP_RATE === "24" && __ENV.PP_WINDOW === "60s"));
if (__ENV.PP_DISPOSABLE !== "pp-hpa" || !allowed)
  throw Error("Expected the disposable settlement comparison profile");
export const options = {
  ...steps,
  noConnectionReuse: !ramp,
  scenarios: {
    pairs: {
      ...steps.scenarios.pairs,
      duration: __ENV.PP_WINDOW,
      preAllocatedVUs:
        headroom === "1" ? 96 : steps.scenarios.pairs.preAllocatedVUs,
    },
  },
};
export default function () {
  settle(
    mix === "three" ? placements[exec.scenario.iterationInTest % 3] : undefined,
  );
}
