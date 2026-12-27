import { localOracle } from "../../../packages/contracts/local-oracle.js";
import { checkout, commitTime } from "./metrics.js";
import db from "oracledb";
let adsPool: db.Pool | undefined;
export async function closeAdsPool() {
  await adsPool?.close(5);
  adsPool = undefined;
}
// Thin pools can return from createPool before poolMin sessions are usable.
// Hold each checkout until all slots have been acquired, before listening.
export async function prepareSessions(pool: db.Pool) {
  const sessions: db.Connection[] = [];
  try {
    for (let i = 0; i < pool.poolMax; i++)
      sessions.push(await pool.getConnection());
  } finally {
    await Promise.all(sessions.map((session) => session.close()));
  }
}
export async function connect(prepare = false) {
  adsPool = await db.createPool({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString: localOracle(process.env.PP_DB_CONNECT),
    poolMin: prepare ? 6 : 1,
    poolMax: 6,
  });
  if (prepare) {
    try {
      await prepareSessions(adsPool);
    } catch (error) {
      await closeAdsPool();
      throw error;
    }
  }
  await transaction(async (c) => {
    await c.execute(
      "create table if not exists schema_version (version number primary key)",
    );
    await c.execute(
      "merge into schema_version s using (select 1 v from dual) d on (s.version=d.v) when not matched then insert(version) values(d.v)",
    );
  });
}
export function commit(c: db.Connection) {
  return commitTime.measure(() => c.commit());
}
export async function transaction<T>(fn: (c: db.Connection) => Promise<T>) {
  return withConnection(async (c) => {
    const value = await fn(c);
    await commit(c);
    return value;
  });
}
export async function withConnection<T>(fn: (c: db.Connection) => Promise<T>) {
  const c = await checkout.measure(() => db.getConnection());
  try {
    return await fn(c);
  } finally {
    await c.close();
  }
}
export async function health() {
  return transaction(async (c) => ({
    database: "Oracle",
    version: (
      await c.execute<[number]>("select max(version) from schema_version")
    ).rows?.[0][0],
  }));
}

// An empty outbox poll owns no writes. Release its connection without a commit.
export function eventTransaction<T>(
  fn: (c: db.Connection) => Promise<T>,
  changed: (value: T) => boolean = () => true,
) {
  return withConnection(async (c) => {
    const value = await fn(c);
    if (changed(value)) await commit(c);
    return value;
  });
}
