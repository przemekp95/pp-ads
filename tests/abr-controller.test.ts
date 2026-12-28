import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { AbrController } from "../apps/api/media/abr-controller.js";
test("only an administrator with a valid ingest id can schedule ABR", async () => {
  process.env.PP_PROFILE = "local";
  const controller = new AbrController();
  const token = randomBytes(32).toString("hex");
  process.env.MEDIA_OPERATOR_TOKEN = token;
  await assert.rejects(controller.start("", { id: "bad" }), {
    name: "UnauthorizedException",
  });
  await assert.rejects(
    controller.start(`Bearer ${token}`, { id: "a".repeat(32) }),
    { name: "ForbiddenException" },
  );
  const admin = randomBytes(32).toString("hex");
  process.env.MEDIA_ADMIN_TOKEN = admin;
  await assert.rejects(controller.start(`Bearer ${admin}`, { id: "../bad" }), {
    name: "BadRequestException",
  });
});
import { publish } from "../apps/api/media/publication.js";
import { draft } from "./media-library-fixture.js";
import type db from "oracledb";

test("EME publication blocks an absent ABR job before copying any asset", async () => {
  const data = draft();
  data.tracks = [];
  data.bundle.files = [data.source.id, data.artwork.id];
  data.bundle.rights = data.rights.id = "pp/film/eme";
  const rows = [
    [1],
    ["id", data.source.sha256, "2000-01-01", "2099-01-01"],
    ["editor", "now", JSON.stringify(data)],
  ];
  const c = {
    execute: async () => ({ rows: [rows.shift()] }),
  } as unknown as db.Connection;
  await assert.rejects(
    publish(c, {
      title: "film",
      version: 1,
      avod: true,
      mode: "vod",
      device: "web",
      territory: "PL",
    }),
    { name: "ConflictException", message: "ABR_REQUIRED" },
  );
});

test("publication refuses unknown profiles and non-synthetic sources before copying", async () => {
  for (const [profile, origin] of [
    ["widevine", "synthetic"],
    ["unknown", "synthetic"],
    ["license", "licensed"],
    ["eme", "licensed"],
  ]) {
    const data = draft();
    data.tracks = [];
    data.source.origin = origin;
    data.bundle.files = [data.source.id, data.artwork.id];
    data.bundle.rights = data.rights.id = `pp/film/${profile}`;
    const rows = [
      [1],
      ["id", data.source.sha256, "2000-01-01", "2099-01-01"],
      ["editor", "now", JSON.stringify(data)],
    ];
    const c = {
      execute: async () => ({ rows: [rows.shift()] }),
    } as unknown as db.Connection;
    await assert.rejects(
      publish(c, {
        title: "film",
        version: 1,
        avod: true,
        mode: "vod",
        device: "web",
        territory: "PL",
      }),
      { name: "ForbiddenException" },
    );
  }
});
