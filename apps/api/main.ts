import { MediaModule } from "./media/module.js";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { StreamModule } from "./stream/index.js";
import {
  AdsModule,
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
@Module({ controllers: [Api], imports: [AdsModule, StreamModule, MediaModule] })
class App {}
async function start() {
  const port =
    process.env.PP_PROFILE === "local" && process.env.PP_PROOF === "1"
      ? 4318
      : 4317;
  const host = `127.0.0.1:${port}`;
  await connect();
  await migrate();
  await migrateAds();
  await migrateHouse();
  await migrateDecisions();
  const app = await NestFactory.create(App, { rawBody: true });
  app.use(
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      const origin = `http://${host}`;
      const hook =
        /^\/api\/v1\/hooks\/[AB]$/.test(req.path) &&
        req.headers.origin === undefined;
      if (
        req.headers.host !== host ||
        (req.method === "POST" && !hook && req.headers.origin !== origin)
      )
        return res.sendStatus(403);
      next();
    },
  );
  app.use(
    "/api/v1",
    (
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      res.set({ "X-Request-Id": randomUUID(), "Cache-Control": "no-store" });
      next();
    },
  );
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
  app.use(
    "/api/v1/campaigns/:id/spot",
    express.raw({ type: "video/webm", limit: "10mb", inflate: false }),
  );
  app.use("/auth/callback", (_req: express.Request, res: express.Response) =>
    res
      .set("Cache-Control", "no-store")
      .sendFile(resolve("dist/web/index.html")),
  );
  app.use("/media", express.static(".local/media"));
  app.use(express.static("dist/web"));
  await app.listen(port, "127.0.0.1");
}
void start();
