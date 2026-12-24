import { check } from "k6";
import { Counter, Trend } from "k6/metrics";
import { reserve, post, body } from "./endurance.js";
export function settle(placement) {
  const reservation = reserve(placement);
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
