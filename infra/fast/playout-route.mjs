import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { readSchedule, approve } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
import { control } from "./control.mjs";
let dir,
  status = { state: "idle", events: [] };
export async function playoutRoute(req, res) {
  if (!req.url.startsWith("/playout/")) return false;
  const send = (code, data, type = "application/json") => {
    res.writeHead(code, { "Content-Type": type });
    res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return true;
  };
  if (req.method === "POST" && req.url === "/playout/start") {
    if (req.headers.origin !== "http://127.0.0.1:18921")
      return send(403, { error: "origin" });
    if (status.state === "running") return send(409, { error: "running" });
    const { draft, revision } = readSchedule();
    if (!revision) return send(409, { error: "schedule" });
    const plan = approve(draft);
    const now = Date.now();
    const fromMs =
      plan.startMs + Math.max(0, Math.ceil((now - plan.startMs) / 2000)) * 2000;
    if (
      revision !== plan.revision ||
      fromMs > now + 60000 ||
      fromMs >= plan.endMs
    )
      return send(409, { error: "schedule window" });
    dir = mkdtempSync(".local/pp-tv/playout-");
    control.begin();
    status = { runId: randomUUID(), state: "running", events: [], revision };
    runPlayout({
      dir,
      plan,
      fromMs,
      maxSegments: Math.min(60, (plan.endMs - fromMs) / 2000),
      select: control.select,
      beforeSelect: control.sample,
      onFault: control.fault,
      onEvents: (events) => {
        status.events = events;
      },
    })
      .then(
        () => {
          control.end();
          status.state = "ended";
        },
        () => {
          control.end(true);
          status.state = "failed";
          status.error = "playout";
        },
      )
      .catch(() => {
        status.state = "failed";
        status.error = "control";
      });
    return send(202, status);
  }
  if (req.method === "GET") {
    if (req.url === "/playout/status") return send(200, status);
    const media = /^\/playout\/(r[12][ab])\/(index\.m3u8|\d{1,3}\.ts)$/.exec(
      req.url,
    );
    if (media && dir) {
      try {
        return send(
          200,
          readFileSync(dir + "/" + media[1] + "/" + media[2]),
          media[2].endsWith(".ts")
            ? "video/mp2t"
            : "application/vnd.apple.mpegurl",
        );
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  return send(404, { error: "missing" });
}
export function playoutRunning() {
  return status.state === "running";
}
