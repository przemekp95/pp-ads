import { Ads, migrateAds } from "./ads.js";
import { Campaign, migrate } from "./campaign.js";
import "reflect-metadata";
import { Module, Controller, Get } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import express from "express";
import { connect, health } from "./db.js";
@Controller("api")
class Api {
  @Get("health") check() {
    return health();
  }
}
@Module({ controllers: [Api, Campaign, Ads] })
class App {}
async function start() {
  await connect();
  await migrate();
  await migrateAds();
  const app = await NestFactory.create(App);
  app.use(
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      const origin = "http://127.0.0.1:4317";
      if (
        req.headers.host !== "127.0.0.1:4317" ||
        (req.method === "POST" && req.headers.origin !== origin)
      )
        return res.sendStatus(403);
      next();
    },
  );
  app.use("/media", express.static(".local/media"));
  app.use(express.static("dist/web"));
  await app.listen(4317, "127.0.0.1");
}
void start();
