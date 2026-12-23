import type db from "oracledb";

// Even CREATE TABLE IF NOT EXISTS may lock the FK parent in Oracle.
// Only static bootstrap DDL is accepted. Keep IF NOT EXISTS for concurrent starters.
export async function missingObjects(c: db.Connection) {
  const { rows } = await c.execute<[string, string]>(
    "select object_type,object_name from user_objects where object_type in ('TABLE','INDEX','TRIGGER') and generated='N'",
  );
  const existing = new Set(rows?.map(([kind, name]) => kind + " " + name));
  return async (ddl: string) => {
    const parts =
      /^create (table|index|trigger) if not exists ([a-z0-9_]+)\b/i.exec(ddl);
    if (!parts) throw Error("Unexpected bootstrap statement");
    if (!existing.has((parts[1] + " " + parts[2]).toUpperCase()))
      await c.execute(ddl);
  };
}
