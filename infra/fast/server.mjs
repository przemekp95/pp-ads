import { pagePath } from "./page-path.mjs";
import { scheduleRoute } from "./schedule.mjs";
import { controlRoute } from "./control.mjs";
import { playoutRoute, playoutRunning } from "./playout-route.mjs";
import { ChannelEngine } from "eyevinn-channel-engine";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { windowFor, guide, refresh } from "./channel.mjs";
const host = "127.0.0.1:18921",
  base = "http://" + host,
  origin = "http://127.0.0.1:4322";
const dir = ".local/pp-tv/",
  spot = readFileSync(".local/media/spot.webm");
const engine = new ChannelEngine(
  {
    async getNextVod() {
      return { id: randomUUID(), title: "PP TV", uri: base + "/master.m3u8" };
    },
  },
  {
    averageSegmentDuration: 2000,
    channelManager: {
      getChannels: () => [
        {
          id: "tv",
          profile: [
            { bw: 900000, codecs: "avc1.4d401f", resolution: [960, 540] },
          ],
        },
      ],
    },
  },
);
const viewers = new Map();
async function post(path, data) {
  const r = await fetch(origin + "/api/v1/" + path, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(2000),
    redirect: "error",
  });
  if (!r.ok) throw Error("Stream " + r.status);
  return path === "decisions/media"
    ? Buffer.from(await r.arrayBuffer())
    : r.json();
}
async function reserve(viewer) {
  try {
    const signed = await post("stream/break", {
      placement: "mid-roll",
      vp9: true,
      session: viewer.id,
    });
    if (!(await post("decisions", signed)).fill) return;
    viewer.signed = signed;
    if (!(await post("decisions/media", signed)).equals(spot))
      throw Error("Unknown asset");
    viewer.fill = true;
  } catch {
    await release(viewer);
  }
}
async function release(v) {
  if (v.signed && !v.seen)
    await post("decisions/release", v.signed).catch(() => {});
}
setInterval(() => {
  for (const [id, v] of viewers) {
    for (const br of v.breaks.values())
      if (!br.expired && Date.now() > br.end) {
        br.expired = true;
        void release(br);
      }
    if (Date.now() > v.end) viewers.delete(id);
  }
}, 1000);
async function playlist() {
  const text = (await engine.getMediaManifests("tv"))[900000];
  if (!text?.includes("/film")) throw Error("Waiting for HLS");
  return text;
}
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; worker-src blob:; media-src 'self' blob:; frame-ancestors 'none'",
  );
  const send = (type, data) => {
    res.setHeader("Content-Type", type);
    res.end(data);
  };
  const hls = (data) => send("application/vnd.apple.mpegurl", data);
  const json = (data) => send("application/json", JSON.stringify(data));
  const path = pagePath(req);
  try {
    if (
      req.headers.host !== host ||
      !["GET", "POST"].includes(req.method) ||
      (req.method === "POST" && req.headers.origin !== base)
    )
      return res.writeHead(403).end();
    if (await scheduleRoute(req, res, undefined, playoutRunning)) return;
    if (await controlRoute(req, res)) return;
    if (await playoutRoute(req, res)) return;
    if (req.method === "GET" && path === "/broadcast")
      return send(
        "text/html; charset=utf-8",
        readFileSync("infra/fast/broadcast.html"),
      );
    if (
      req.method === "GET" &&
      (path === "/broadcast.js" || path === "/broadcast-model.mjs")
    )
      return send("text/javascript", readFileSync("infra/fast" + path));
    const v = viewers.get(req.headers["x-pp-viewer"]);
    const cue = Number(path.match(/[?]cue=(\d+)$/)?.[1]);
    const br = v?.breaks.get(cue);
    if (req.method === "POST") {
      if (path === "/join") {
        const list = await playlist();
        if (viewers.size >= 32) return res.writeHead(429).end();
        const id = randomUUID(),
          viewer = { id, breaks: new Map() };
        viewers.set(id, viewer);
        const first = await refresh(viewer, list, reserve);
        return json({ id, slot: first.slot, fill: !!first.fill });
      }
      if (
        path === "/confirm?cue=" + cue &&
        br?.fill &&
        br.served &&
        Date.now() < br.end
      ) {
        const result = await post("decisions/confirm", br.signed);
        br.seen = result.state === "spent";
        return json(result);
      }
      return res.writeHead(409).end();
    }
    if (path === "/")
      return send(
        "text/html; charset=utf-8",
        readFileSync("infra/fast/index.html"),
      );
    if (path === "/player.js")
      return send("text/javascript", readFileSync("infra/fast/player.js"));
    if (path === "/tv.css")
      return send("text/css", readFileSync("infra/fast/tv.css"));
    if (path === "/hls.js")
      return send(
        "text/javascript",
        readFileSync("node_modules/hls.js/dist/hls.min.js"),
      );
    if (path === "/master.m3u8")
      return hls(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=960x540,CODECS="avc1.4d401f"\nfilm.m3u8\n',
      );
    if (path === "/film.m3u8") return hls(readFileSync(dir + "film.m3u8"));
    if (/^\/film\d{1,2}\.ts$/.test(path))
      return send("video/mp2t", readFileSync(dir + path.slice(1)));
    if (/^\/spot[0-4]\.ts\?cue=\d+$/.test(path)) {
      // Synthetic public media can outlive a reservation.
      if (br?.fill) br.served = true;
      return send(
        "video/mp2t",
        readFileSync(dir + path.slice(1).split("?")[0]),
      );
    }
    if (path === "/live.m3u8") {
      let list = await playlist();
      if (v) {
        await refresh(v, list, reserve);
        list = windowFor(v, list);
      }
      return hls(list);
    }
    if (path === "/guide") {
      const list = await playlist();
      const i = Number([...list.matchAll(/film(\d+)\.ts/g)].at(-1)[1]);
      return json({ ...guide(i), edge: i });
    }
    res.writeHead(404).end();
  } catch (e) {
    res.writeHead(503).end("Unavailable");
  }
});
server.listen(18921, "127.0.0.1", () => engine.start());
