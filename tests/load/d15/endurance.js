import exec from "k6/execution";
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
  const offset = __ENV.PP_STEADY_TMPFS === "1" ? 20000 : 0;
  const dial =
    __ENV.PP_STEADY === "dual-local"
      ? "http://127.0.0.1:" +
        (offset +
          (port === 4321 && exec.scenario.iterationInTest % 2 ? 14321 : port))
      : origin;
  const response = http.post(dial + "/api/v1/" + path, body, {
    headers: {
      Host: origin.slice(7),
      Origin: origin,
      "Content-Type": "application/json",
    },
    timeout: "2s",
    redirects: 0,
  });
  if (
    response.status !== 201 ||
    (path === "decisions" && response.timings.duration > 400)
  )
    diagnose(path, response, response.status !== 201 ? "http" : "slow");
  return response;
}
// Never log signed tickets, headers or response bodies.
function diagnose(path, response, reason) {
  console.warn(
    JSON.stringify({
      reason,
      path,
      iteration: exec.scenario.iterationInTest,
      at: Date.now(),
      status: response.status,
      errorCode: response.error_code,
      durationMs: response.timings.duration,
    }),
  );
}
// Fail a check instead of losing the iteration to a JSON parsing exception.
function body(response) {
  if (response.status !== 201) return null;
  try {
    return response.json();
  } catch {
    return null;
  }
}
export function reserve(placement) {
  const ticket = post(
    4322,
    "stream/break",
    JSON.stringify({ vp9: true, placement }),
  );
  if (!check(ticket, { issued: (r) => body(r) !== null })) return;
  const choice = post(4321, "decisions", ticket.body);
  decision.add(choice.timings.duration);
  const ad = body(choice);
  if (
    !check(choice, {
      filled: () =>
        ad?.fill === true &&
        typeof ad.campaign === "string" &&
        ad.campaign.length > 0,
    })
  ) {
    if (choice.status === 201)
      diagnose(
        "decisions",
        choice,
        ad?.fill === false ? "no_fill" : "invalid_response",
      );
    return;
  }
  return { ticket, ad };
}
export default function () {
  const reservation = reserve();
  if (!reservation) return;
  const { ticket, ad } = reservation;
  const release = post(4321, "decisions/release", ticket.body);
  const receipt = body(release);
  check(release, {
    released: () =>
      receipt?.campaign === ad.campaign &&
      receipt.state === "released" &&
      receipt.reconciled === true,
  });
}

export { post, body };
