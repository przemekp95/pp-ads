import http from "k6/http";
import { check } from "k6";
import { Rate } from "k6/metrics";
const base = "http://127.0.0.1:4317";
const valid = new Rate("valid_decisions");
const rate = Number(__ENV.PP_RATE || 2);
const seconds = Number(__ENV.PP_SECONDS || 10);
if (
  !Number.isInteger(rate) ||
  rate < 1 ||
  rate > 1000 ||
  !Number.isInteger(seconds) ||
  seconds < 1 ||
  seconds > 60
)
  throw Error("Invalid local load profile");
export const options = {
  scenarios: {
    decisions: {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "1s",
      duration: seconds + "s",
      preAllocatedVUs: Math.min(16, rate + 1),
      maxVUs: Math.min(100, rate + 4),
    },
  },
  thresholds: {
    http_req_failed: ["rate==0"],
    valid_decisions: ["rate==1"],
    dropped_iterations: ["count==0"],
  },
};
const headers = { Origin: base, "Content-Type": "application/json" };
export default function () {
  const issued = http.post(
    base + "/api/v1/stream/break",
    JSON.stringify({ vp9: true }),
    { headers, timeout: "3s" },
  );
  if (issued.status !== 201) {
    valid.add(false);
    return;
  }
  const decision = http.post(base + "/api/v1/decisions", issued.body, {
    headers,
    timeout: "3s",
  });
  valid.add(
    check(decision, {
      "choice or no-fill": (r) =>
        r.status === 201 && typeof r.json("fill") === "boolean",
    }),
  );
}
