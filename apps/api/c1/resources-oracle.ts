import db from "oracledb";
import type { CompanyDirectory, Session } from "./company.js";
import { scope, resourceId } from "./resources.js";

// Only provision a new disposable proof schema. Neither table stores live data.
export async function provisionResources(c: db.Connection) {
  await c.execute(`create table c1_asset (
 tenant_id varchar2(128) not null,
 asset_id varchar2(64) not null,
 byte_count number(16) not null check (byte_count>0),
 primary key (tenant_id,asset_id))`);
  await c.execute(`create table c1_export (
 tenant_id varchar2(128) not null,
 export_id varchar2(64) not null,
 asset_id varchar2(64) not null,
 primary key (tenant_id,export_id),
 foreign key (tenant_id,asset_id) references c1_asset(tenant_id,asset_id))`);
}

export class OracleResources {
  constructor(private readonly directory: CompanyDirectory) {}
  async #run(
    actor: Session,
    action: "read" | "finance" | "campaign",
    sql: string,
    params: Record<string, string | number>,
    write: boolean,
  ) {
    const tenant = scope(this.directory, actor, action);
    const verify = () => {
      if (scope(this.directory, actor, action) !== tenant)
        throw Error("membership changed");
    };
    const c = await db.getConnection();
    let size: number | undefined;
    try {
      verify();
      const result = await c.execute<[number]>(
        sql,
        { ...params, tenant },
        { autoCommit: false },
      );
      verify();
      if (write) await c.commit();
      else size = result.rows?.[0]?.[0];
    } catch (error) {
      await c.rollback();
      throw error;
    } finally {
      await c.close();
    }
    if (!write) {
      verify();
      if (size === undefined) throw Error("unavailable");
    }
    return size;
  }
  async put(actor: Session, id: string, size: number) {
    if (!Number.isSafeInteger(size) || size <= 0) throw Error("invalid size");
    await this.#run(
      actor,
      "campaign",
      "insert into c1_asset(tenant_id,asset_id,byte_count) values(:tenant,:asset,:bytes)",
      { asset: resourceId(id), bytes: size },
      true,
    );
  }
  async publish(actor: Session, id: string, asset: string) {
    await this.#run(
      actor,
      "finance",
      "insert into c1_export(tenant_id,export_id,asset_id) values(:tenant,:eid,:asset)",
      { eid: resourceId(id), asset: resourceId(asset) },
      true,
    );
  }
  async read(actor: Session, id: string) {
    return this.#run(
      actor,
      "read",
      "select byte_count from c1_asset where tenant_id=:tenant and asset_id=:asset",
      { asset: resourceId(id) },
      false,
    );
  }
  async download(actor: Session, id: string) {
    return this.#run(
      actor,
      "finance",
      `select a.byte_count from c1_export e
 join c1_asset a on a.tenant_id=e.tenant_id and a.asset_id=e.asset_id
 where e.tenant_id=:tenant and e.export_id=:eid`,
      { eid: resourceId(id) },
      false,
    );
  }
}
