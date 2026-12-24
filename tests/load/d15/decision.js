import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";
const batch = JSON.parse(open(__ENV.PP_BATCH));
const pair = new Trend("decision_release", true);
const origin = "http://127.0.0.1:4321";
export const options = {
  vus: 1,
  iterations: 5,
  thresholds: {
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    decision_release: ["max<2000"],
  },
};
export default function () {
  const body = JSON.stringify(batch[__ITER]);
  function send(path) {
    return http.post(`${origin}/api/v1/decisions${path}`, body, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      redirects: 0,
      timeout: "2s",
    });
  }
  const start = Date.now();
  const choice = send("");
  const release = send("/release");
  pair.add(Date.now() - start);
  check(choice, {
    "filled and released": (r) =>
      r.status === 201 &&
      release.status === 201 &&
      r.json("fill") === true &&
      release.json("campaign") === r.json("campaign") &&
      release.json("state") === "released" &&
      release.json("reconciled") === true,
  });
  sleep(0.25);
}
