import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import {
  inspectLab,
  SessionController,
  closeStreamPool,
} from "./stream/index.js";
import { closeMediaPool, MediaModule } from "./media/module.js";
import { resolve } from "node:path";
import { telemetry } from "../../packages/contracts/telemetry.js";
import {
  AdClient,
  StreamModule,
  streamHealth,
  streamMetrics,
  prepareStream,
} from "./stream/index.js";
import {
  vastSummary,
  AdsModule,
  startExpiry,
  startReporting,
  startEvents,
  eventMetrics,
  closeAdsPool,
  migrateAds,
  migrateHouse,
  migrateDecisions,
  migrate,
  connect,
  health,
} from "./ads/index.js";
import "reflect-metadata";
import { Module, Controller, Get } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express from "express";
@Controller("api")
class Api {
  @Get("health") check() {
    return health();
  }
}
@Controller("api")
class StreamApi {
  @Get("health") check() {
    return streamHealth();
  }
}
async function start() {
  const mode = serviceProfile(process.env.PP_SERVICE);
  const port =
    mode === "ads"
      ? 4321
      : mode === "stream"
        ? 4322
        : process.env.PP_PROFILE === "local" && process.env.PP_PROOF === "1"
          ? 4318
          : 4317;

  if (mode === "stream") await prepareStream();
  else {
    await connect(mode === "ads");
    await migrate();
    await migrateAds();
    await migrateHouse();
    await migrateDecisions();
  }
  let stopBackground: (() => Promise<void>) | undefined;
  const app = await createHttp(mode, process.env, () => stopBackground?.());
  await app.listen(port, listenHost(mode, process.env));
  if (mode !== "stream") {
    const stopHolds = startExpiry(),
      stopReports = startReporting(),
      stopEvents = startEvents();
    stopBackground = async () => {
      await Promise.all([stopHolds(), stopReports(), stopEvents()]);
    };
    (app.getHttpServer() as Server).once("close", stopBackground);
  }
}
type Profile = "demo" | "ads" | "stream";
export function listenHost(mode: Profile, env: NodeJS.ProcessEnv) {
  return mode !== "demo" &&
    env.PP_PROFILE === "local" &&
    env.PP_BIND_POD === "1"
    ? "0.0.0.0"
    : "127.0.0.1";
}
export function serviceProfile(value: string | undefined): Profile {
  if (value === undefined) return "demo";
  if (value === "demo" || value === "ads" || value === "stream") return value;
  throw Error("Invalid PP_SERVICE");
}
export async function createHttp(
  mode: Profile,
  env: NodeJS.ProcessEnv = process.env,
  stopJobs?: () => Promise<void> | undefined,
) {
  const pod = listenHost(mode, env) === "0.0.0.0";
  @Module({
    controllers:
      mode === "stream" ? [StreamApi, AdClient, SessionController] : [Api],
    imports: [
      ...(mode === "stream" ? [] : [AdsModule]),
      ...(mode === "ads" ? [] : [StreamModule, MediaModule]),
    ],
  })
  class App {}
  const app = await NestFactory.create(App, {
    rawBody: true,
    logger: import.meta.main ? ["error", "warn", "log"] : false,
  });
  // Local clients can revisit a socket every 6–24 s (24 VUs at 4–1 cycles/s).
  // Avoid racing Node’s 5 s idle timeout plus 1 s buffer on a non-retried POST.
  if (mode !== "demo" && env.PP_PROFILE === "local")
    (app.getHttpServer() as Server).keepAliveTimeout = 30_000;
  app.use(
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      const host = `127.0.0.1:${req.socket.localPort}`;
      const internal =
        pod &&
        mode === "ads" &&
        req.headers.host === `pp-ads:${req.socket.localPort}`;
      const origin = `http://${internal ? req.headers.host : host}`;
      const hook =
        /^\/api\/v1\/hooks\/[AB]$/.test(req.path) &&
        req.headers.origin === undefined;
      if (
        (!internal && req.headers.host !== host) ||
        (req.method === "POST" && !hook && req.headers.origin !== origin)
      )
        return res.sendStatus(403);
      next();
    },
  );
  app.use(
    telemetry(mode, pod, mode === "stream" ? streamMetrics : eventMetrics),
  );
  app.use(
    "/api/v1",
    (
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      res.set({
        "Cache-Control": _req.path.startsWith("/vod/")
          ? "private, no-store"
          : "no-store",
      });
      next();
    },
  );
  if (mode !== "ads") {
    app.use(
      "/api/v1/hooks",
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
      ) => {
        if (req.method !== "POST") return next();
        if (
          !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
            req.headers["content-type"] ?? "",
          ) ||
          req.headers["content-encoding"] !== undefined
        )
          return res.sendStatus(415);
        next();
      },
      express.raw({ type: "application/json", limit: 4096, inflate: false }),
      (
        req: express.Request & { rawBody?: Buffer },
        _res: express.Response,
        next: express.NextFunction,
      ) => {
        if (Buffer.isBuffer(req.body)) req.rawBody = req.body;
        next();
      },
    );
    app.use(
      "/api/v1/media/ingest",
      express.raw({ type: "video/webm", limit: "16mb", inflate: false }),
    );
  }
  if (mode !== "stream")
    app.use(
      "/api/v1/campaigns/:id/spot",
      express.raw({ type: "video/webm", limit: "10mb", inflate: false }),
    );
  const proof = !pod && env.PP_PROFILE === "local" && env.PP_PROOF === "1";
  const http = app.getHttpAdapter().getInstance() as express.Express;
  if (proof && mode === "ads")
    http.get("/api/lab/vast", (_req, res) => {
      res.set("Cache-Control", "no-store").json(vastSummary());
    });
  if (proof && mode === "stream")
    http.get("/api/lab/synthetic", (_req, res) =>
      res
        .set("Cache-Control", "no-store")
        .sendFile("spot.webm", { root: resolve(".local/media") }),
    );
  if (proof && mode === "stream")
    http.get("/api/lab", async (_req, res) => {
      const [remote, stream] = await Promise.all([
        inspectLab(),
        streamHealth().then(
          () => true,
          () => false,
        ),
      ]);
      res.set("Cache-Control", "no-store").json({ ...remote, stream });
    });
  if (mode !== "ads" || proof) {
    http.get(
      ["/", "/index.html", "/auth/callback"],
      async (_req, res, next) => {
        try {
          const html = await readFile(resolve("dist/web/index.html"), "utf8");
          res
            .set("Cache-Control", "no-store")
            .type("html")
            .send(
              html.replace(
                "<head>",
                `<head><meta name="pp-service" content="${mode}"><meta name="pp-lab" content="${proof && mode !== "demo"}">`,
              ),
            );
        } catch (error) {
          next(error);
        }
      },
    );
    if (mode === "stream")
      http.get(
        /^\/media\/dash\/(film\.mpd|(init|[1-9]|[1-3][0-9]|4[0-5])\.m4s)$/,
        (req, res) =>
          res.sendFile(req.params[0], { root: resolve(".local/media/dash") }),
      );
    if (mode === "demo") app.use("/media", express.static(".local/media"));
    app.use(express.static("dist/web"));
  }
  if (mode !== "demo") {
    for (const asset of mode === "ads"
      ? ["spot.webm"]
      : ["film.webm", "cover.jpg"]) {
      app
        .getHttpAdapter()
        .get(
          `/media/${asset}`,
          (_req: express.Request, res: express.Response) =>
            res.sendFile(asset, { root: resolve(".local/media") }),
        );
    }
  }
  if (pod) {
    // Node runs as PID 1. Leave five seconds before the kubelet's hard stop.
    const server = app.getHttpServer();
    const drain = () => {
      const deadline = setTimeout(() => {
        console.error("Pod shutdown timed out");
        process.exit(1);
      }, 20_000);
      deadline.unref();
      void Promise.all([stopJobs?.(), app.close()])
        .then(async () => {
          if (mode === "ads") await closeAdsPool();
          else await Promise.all([closeStreamPool(), closeMediaPool()]);
        })
        .catch(() => {
          console.error("Pod shutdown failed");
          process.exitCode = 1;
        });
    };
    server.once("listening", () => process.once("SIGTERM", drain));
    server.once("close", () => process.off("SIGTERM", drain));
  }
  return app;
}
if (import.meta.main) void start();
