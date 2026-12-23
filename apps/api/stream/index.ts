import { localOracle } from "../../../packages/contracts/local-oracle.js";
import { BreakIssuer } from "./break.js";
import { Controller, Get, Module, NotFoundException } from "@nestjs/common";
import db from "oracledb";
import { film } from "../../../packages/contracts/index.js";
@Controller("api/stream")
class Catalog {
  @Get("film") async current() {
    const c = await db.getConnection({
      user: "PP_STREAM",
      password: process.env.STREAM_PASS,
      connectString: localOracle(process.env.PP_DB_CONNECT),
    });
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
