import { campaignLock } from "./metrics.js";
import db from "oracledb";

// Epoch milliseconds on the database clock, independent of session timezone.
export const oracleMillis = `(round((cast(sys_extract_utc(systimestamp) as date)
 - date '1970-01-01')*86400)*1000 + to_number(to_char(systimestamp,'FF3')))`;

export type ChoiceDraft = {
  occ: string;
  fp: string;
  outcome: string;
  reason: string;
};

// Read time after lock acquisition, including any time spent waiting.
export async function lockedTime(
  c: db.Connection,
  id: string,
  wait: 0 | 1 | 2,
  draft?: ChoiceDraft,
) {
  const result = await campaignLock.measure(() =>
    c.execute<{ stamp: number; ownerId: string }>(
      `declare
  head_version number;
 begin
  ${draft ? "insert into ad_choice(occurrence,fingerprint,outcome,reason) values (:occ,:fp,:outcome,:reason);" : ""}
  select version,tenant_id into head_version,:ownerId from house_campaign where id=:id for update ${wait === 0 ? "nowait" : "wait " + wait};
  select ${oracleMillis} into :stamp from dual;
 end;`,
      {
        ...draft,
        id,
        ownerId: { dir: db.BIND_OUT, type: db.STRING, maxSize: 256 },
        stamp: { dir: db.BIND_OUT, type: db.NUMBER },
      },
    ),
  );
  if (!result.outBinds) throw Error("Missing database clock");
  return result.outBinds;
}
