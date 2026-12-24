import http from "k6/http";
import { check } from "k6";
import { Trend } from "k6/metrics";
const decision = new Trend("decision_ms", true);
const duration = __ENV.PP_WINDOW;
if (!["60s", "10s"].includes(duration))
  throw Error("Choose 10s or 60s on disposable Ness only");
const failFast = (threshold) => ({ threshold, abortOnFail: true });
export const options = {
  scenarios: {
    pairs: {
      executor: "constant-arrival-rate",
      rate: 4,
      timeUnit: "1s",
      duration,
      preAllocatedVUs: 8,
      gracefulStop: "10s",
    },
  },
  thresholds: {
    checks: [failFast("rate==1")],
    http_req_failed: [failFast("rate==0")],
    dropped_iterations: [failFast("count==0")],
    decision_ms: ["p(95)<=150", "p(99)<=300", failFast("max<=400")],
  },
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
};
function post(port, path, body) {
  const origin = "http://127.0.0.1:" + port;
  return http.post(origin + "/api/v1/" + path, body, {
    headers: { Origin: origin, "Content-Type": "application/json" },
    timeout: "2s",
    redirects: 0,
  });
}
export default function () {
  const ticket = post(4322, "stream/break", '{"vp9":true}');
  if (!check(ticket, { issued: (r) => r.status === 201 })) return;
  const choice = post(4321, "decisions", ticket.body);
  decision.add(choice.timings.duration);
  if (
    !check(choice, {
      filled: (r) => r.status === 201 && r.json("fill") === true,
    })
  )
    return;
  const release = post(4321, "decisions/release", ticket.body);
  check(release, {
    released: (r) =>
      r.status === 201 &&
      r.json("campaign") === choice.json("campaign") &&
      r.json("state") === "released" &&
      r.json("reconciled") === true,
  });
}
