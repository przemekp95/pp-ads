import { readFileSync } from "node:fs";
import { createArchive } from "./archive.mjs";

const day = 86400000;
export async function createArchiveDemo(dir) {
  const anchor = Math.floor(Date.now() / 2000) * 2000;
  const targets = {
    live: ["live", 6000, "studio"],
    start: ["dvr", 3600000, "studio"],
    rewind: ["dvr", 5400000, "film"],
    catchup: ["catchup", 6 * day, "archive"],
    outside: ["dvr", 7202000, "film"],
    blocked: ["dvr", 1800000, "restricted"],
    expired: ["catchup", 5 * day, "expired"],
  };
  const regions = new Map();
  for (const region of ["r1", "r2"]) {
    let now = anchor - 10000;
    const archive = createArchive(region, () => now, undefined, Date.now);
    archive.record({
      kind: "program",
      programId: "expired",
      startMs: anchor - 5 * day,
      untilMs: anchor,
      rights: ["catchup"],
      caption: "PP TV",
      bytes: readFileSync(dir + "/9.ts"),
    });
    now = anchor;
    for (const [index, [mode, offset, programId]] of Object.values(targets)
      .slice(0, 6)
      .entries()) {
      for (let j = 0; j < 3; j++) {
        archive.record({
          kind: "program",
          programId,
          startMs: anchor - offset + j * 2000,
          untilMs: anchor + day,
          rights: programId === "restricted" ? ["live"] : [mode],
          caption: "PP TV · " + programId,
          bytes: readFileSync(dir + "/" + ((index % 4) * 3 + j) + ".ts"),
        });
      }
    }
    archive.purge();
    regions.set(region, archive);
  }
  return async (req, res) => {
    if (!req.url.startsWith("/archive/")) return false;
    const send = (code, type, data) => {
      res.writeHead(code, {
        "Content-Type": type,
        "Cache-Control": "no-store",
      });
      res.end(data);
      return true;
    };
    const json = "application/json";
    const [, , region, action, ...rest] = req.url.split("/");
    const archive = regions.get(region);
    if (req.method === "GET" && archive) {
      if (!rest.length && Object.hasOwn(targets, action)) {
        const [mode, offset] = targets[action];
        const ticket = archive.open(mode, anchor - offset);
        if (ticket)
          return send(
            200,
            json,
            JSON.stringify({
              ...ticket,
              clock: "simulated",
              anchorMs: anchor,
              wallMs: Date.now(),
            }),
          );
      } else {
        const data = archive.read(req.url);
        if (data !== null)
          return send(
            200,
            req.url.endsWith(".ts")
              ? "video/mp2t"
              : req.url.endsWith(".vtt")
                ? "text/vtt; charset=utf-8"
                : "application/vnd.apple.mpegurl",
            data,
          );
      }
    }
    return send(403, json, JSON.stringify({ error: "forbidden" }));
  };
}
