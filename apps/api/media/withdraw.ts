import type db from "oracledb";
export async function withdraw(
  c: db.Connection,
  title: string,
  v: number,
  actor: string,
  nonce?: string,
) {
  const key = { title, v };
  const removed = await c.execute(
    "delete from media_release where publisher_id='pp' and title_id=:title and revision_no=:v and (:nonce is null or access_key=:nonce)",
    { ...key, nonce: nonce ?? null },
  );
  if (removed.rowsAffected)
    await c.execute(
      "insert into media_release_log(publisher_id,title_id,revision_no,actor,operation) values('pp',:title,:v,:actor,'withdraw')",
      { ...key, actor },
    );
  return !!removed.rowsAffected;
}
