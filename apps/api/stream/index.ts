export { AdClient } from "./ads-client.js";
import { localOracle } from "../../../packages/contracts/local-oracle.js";
import { BreakIssuer } from "./break.js";
import { Controller, Get, Module, NotFoundException } from "@nestjs/common";
import db from "oracledb";
import { film } from "../../../packages/contracts/index.js";
let streamPool: Promise<db.Pool> | undefined;
export async function closeStreamPool() {
  await (await streamPool)?.close(5);
  streamPool = undefined;
}
async function connection() {
  streamPool ??= db
    .createPool({
      user: "PP_STREAM",
      password: process.env.STREAM_PASS,
      connectString: localOracle(process.env.PP_DB_CONNECT),
      poolAlias: "stream_local",
      poolMin: 0,
      poolMax: 4,
      poolTimeout: 5,
      queueMax: 32,
      queueTimeout: 2000,
    })
    .catch((error) => {
      streamPool = undefined;
      throw error;
    });
  return (await streamPool).getConnection();
}
export async function streamHealth() {
  const c = await connection();
  try {
    await c.execute("select film_id from stream_catalog where 1=0");
    return { database: "Oracle", service: "stream" };
  } finally {
    await c.close();
  }
}
@Controller("api/stream")
class Catalog {
  @Get("film") async current() {
    const c = await connection();
    try {
      const row = (
        await c.execute<[string, string]>(
          "select film_id,title from stream_catalog where film_id=:id",
          { id: "orbita" },
        )
      ).rows?.[0];
      if (!row) throw new NotFoundException();
      return film({ id: row[0], title: row[1] });
    } finally {
      await c.close();
    }
  }
}
@Module({ controllers: [Catalog, BreakIssuer] })
export class StreamModule {}
export { SessionController } from "./session.js";
export { inspectLab } from "./lab.js";

// A cold pool can miss the first checkout while multiple pods start.
// Keep runtime request timeouts unchanged and propagate persistent failures.
export async function prepareStream(
  probe: () => Promise<unknown> = streamHealth,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      await probe();
      return;
    } catch (error) {
      if (
        attempt >= 3 ||
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "NJS-040"
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
