import { traceHeaders } from "../../../packages/contracts/telemetry.js";
import { boundedBody } from "./ads-client.js";
async function diagnostic(path: "health" | "lab/vast") {
  const response = await fetch("http://127.0.0.1:4321/api/" + path, {
    headers: traceHeaders(),
    redirect: "error",
    signal: AbortSignal.timeout(1200),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  return JSON.parse((await boundedBody(response, 1024)).toString("utf8"));
}
async function hubOnline() {
  const response = await fetch("http://127.0.0.1:18093/metrics", {
    signal: AbortSignal.timeout(1200),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  return /^pp_http_requests_total\{service="hub",status="[1-5]xx"\} \d+$/m.test(
    (await boundedBody(response, 2048)).toString("utf8"),
  );
}
export async function inspectLab() {
  const [health, xml, hub] = await Promise.all([
    diagnostic("health").catch(() => null),
    diagnostic("lab/vast").catch(() => null),
    hubOnline().catch(() => false),
  ]);
  const vast =
    typeof xml?.duration === "string" &&
    /^\d\d:\d\d:\d\d$/.test(xml.duration) &&
    Number.isSafeInteger(xml.creatives) &&
    xml.creatives > 0
      ? { duration: xml.duration, creatives: xml.creatives }
      : undefined;
  return { hub, ads: health?.database === "Oracle", vast };
}
