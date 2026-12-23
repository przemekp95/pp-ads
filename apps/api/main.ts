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
@Module({ controllers: [Api] })
class App {}
async function start() {
  await connect();
  const app = await NestFactory.create(App);
  app.use(express.static("dist/web"));
  await app.listen(4317, "127.0.0.1");
}
void start();
