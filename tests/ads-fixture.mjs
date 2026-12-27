import { randomUUID } from "node:crypto";
import {
  revisionInsert,
  revisionBinds,
} from "../dist/apps/api/ads/house-row.js";

export async function seedCampaign(
  c,
  id,
  tenant = "pp-solutions",
  { budget = 100000, daily = 100000 } = {},
) {
  const spot = randomUUID();
  await c.execute(
    "insert into house_spot(id,video) values (:spot,empty_blob())",
    { spot },
  );
  await c.execute(
    "insert into house_campaign(id,version,tenant_id,author_id) values (:id,1,:tenant,'author')",
    { id, tenant },
  );
  await c.execute(
    revisionInsert,
    revisionBinds({
      id,
      version: 1,
      spot,
      status: "running",
      actor: "author",
      author: "author",
      updated: "1970-01-01T00:00:00.000Z",
      start: "1970-01-01T00:00:00.000Z",
      end: "2030-01-01T00:00:00.000Z",
      name: "Test",
      publisher: "PP Stream",
      category: "science",
      placement: "pre-roll",
      content: "orbita",
      priority: 1,
      cpm: 2000,
      budget,
      daily,
      pace: "fast",
      cap: 2,
      url: "https://pp.example/test",
    }),
  );
  return JSON.stringify({ fill: true, campaign: id, version: 1, spot });
}
