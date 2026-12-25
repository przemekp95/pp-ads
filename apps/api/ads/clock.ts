import { campaignLock } from "./metrics.js";
import db from "oracledb";

// Epoch milliseconds on the database clock, independent of session timezone.
export const oracleMillis = `(round((cast(sys_extract_utc(systimestamp) as date)
 - date '1970-01-01')*86400)*1000 + to_number(to_char(systimestamp,'FF3')))`;

// Read time after lock acquisition, including any time spent waiting.
export async function lockedTime(c: db.Connection, id: string, wait: 1 | 2) {
  const result = await campaignLock.measure(() =>
    c.execute<{ stamp: number }>(
      `declare
  head_version number;
 begin
  select version into head_version from house_campaign where id=:id for update wait ${wait};
  select ${oracleMillis} into :stamp from dual;
 end;`,
      { id, stamp: { dir: db.BIND_OUT, type: db.NUMBER } },
    ),
  );
  if (!result.outBinds) throw Error("Missing database clock");
  return result.outBinds.stamp;
}
