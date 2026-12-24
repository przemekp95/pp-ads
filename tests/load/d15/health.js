import http from "k6/http";
import { check, sleep } from "k6";
export const options = {
  vus: 1,
  iterations: 5,
  thresholds: {
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    http_req_duration: ["max<2000"],
  },
};
export default function () {
  const r = http.get("http://127.0.0.1:4322/api/health", {
    redirects: 0,
    timeout: "2s",
  });
  check(r, {
    "stream on Oracle": (x) =>
      x.status === 200 &&
      x.json("service") === "stream" &&
      x.json("database") === "Oracle",
  });
  sleep(0.25);
}
