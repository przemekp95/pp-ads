import { check } from "k6";
import { Counter, Trend } from "k6/metrics";
import { reserve, post, body } from "./endurance.js";
import { options as steps } from "./kube-steps.js";

const ramp = __ENV.PP_RAMP === "1";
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
  scenarios: { pairs: { ...steps.scenarios.pairs, duration: __ENV.PP_WINDOW } },
};
export default function () {
  const reservation = reserve();
  if (!reservation) return;
  const { ticket, ad } = reservation;
  for (const retry of [false, true]) {
    const res = post(4321, "decisions/confirm", ticket.body);
    if (!retry) confirmMs.add(res.timings.duration);
    const r = body(res);
    if (
      !check(res, {
        [retry ? "duplicate" : "confirmed"]: () =>
          r?.state === "spent" &&
          r.campaign === ad.campaign &&
          r.duplicate === retry &&
          r.reconciled === true,
      })
    )
      return;
    if (retry) deduped.add(1);
    else confirmed.add(1);
  }
}
const confirmMs = new Trend("confirm_ms", true),
  confirmed = new Counter("confirmed"),
  deduped = new Counter("deduped");
