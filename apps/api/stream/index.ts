import { HistoryController } from "./history.js";
export { AdClient } from "./ads-client.js";
import { localOracle } from "../../../packages/contracts/local-oracle.js";
import { BreakIssuer } from "./break.js";
import { Controller, Get, Module, NotFoundException } from "@nestjs/common";
import db from "oracledb";
import { film } from "../../../packages/contracts/index.js";
import { duration } from "../../../packages/contracts/duration.js";
const filmDuration = duration("pp_stream_film");
let hits = 0,
  misses = 0;
export async function streamMetrics() {
  return (
    `pp_stream_cache_hits_total ${hits}\npp_stream_cache_misses_total ${misses}\n` +
    filmDuration.text()
  );
}
let streamPool: Promise<db.Pool> | undefined;
// Single public demo film, independent of viewer and session. Count the
// five seconds from checkout start so slow reads cannot extend freshness.
let cachedFilm:
  { expires: number; read: Promise<ReturnType<typeof film>> } | undefined;
export async function closeStreamPool() {
  await (await streamPool)?.close(5);
  streamPool = undefined;
  cachedFilm = undefined;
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
  @Get("film") current() {
    return filmDuration.measure(() => this.lookup());
  }
  private lookup() {
    const now = performance.now();
    if (cachedFilm && now < cachedFilm.expires) {
      hits++;
      return cachedFilm.read;
    }
    misses++;
    const read = this.load().catch((error) => {
      if (cachedFilm?.read === read) cachedFilm = undefined;
      throw error;
    });
    cachedFilm = { expires: now + 5000, read };
    return read;
  }

  private async load() {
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
@Module({
  controllers: [Catalog, BreakIssuer, HistoryController],
  providers: [{ provide: "HISTORY_CONNECTION", useValue: connection }],
})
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
