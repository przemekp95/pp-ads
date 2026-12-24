import type { House } from "../../../packages/contracts/house.js";

export function revisionBinds(house: House) {
  const {
    id,
    version,
    spot,
    name,
    publisher,
    placement,
    category,
    content,
    start,
    end,
    priority,
    cpm,
    budget,
    daily,
    pace,
    cap,
    url,
    status,
    actor,
    updated,
  } = house;
  return {
    campaign_id: id,
    version,
    spot_id: spot,
    name,
    publisher,
    placement,
    category,
    content,
    start_ms: Date.parse(start),
    end_ms: Date.parse(end),
    priority,
    cpm,
    budget,
    daily,
    pace,
    cap,
    url,
    status,
    actor_id: actor,
    updated_ms: Date.parse(updated),
  };
}

export const revisionInsert = `insert into house_revision(
 campaign_id,version,spot_id,name,publisher,placement,category,content,start_ms,end_ms,
 priority,cpm,budget,daily,pace,cap,url,status,actor_id,updated_ms)
values (:campaign_id,:version,:spot_id,:name,:publisher,:placement,:category,:content,:start_ms,:end_ms,
 :priority,:cpm,:budget,:daily,:pace,:cap,:url,:status,:actor_id,:updated_ms)`;

function iso(column: string) {
  // Oracle switches calendars before 1582. Shift early ISO dates by five
  // Gregorian 400-year cycles, then restore their proleptic year.
  const millis = `r.${column}`;
  const format = (value: string) =>
    `to_char(timestamp '1970-01-01 00:00:00' + numtodsinterval((${value})/86400000,'DAY'),'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;
  const shifted = format(`${millis} + ${5 * 146097 * 86400000}`);
  return `case when ${millis} < ${Date.UTC(1600, 0, 1)}
  then to_char(to_number(substr(${shifted},1,4))-2000,'FM0000')||substr(${shifted},5)
  else ${format(millis)} end`;
}

// Only the API projection is JSON. The revision key identifies the historical
// row, even when its campaign has advanced to another version.
export const housePayload = `json_object(
 'id' value r.campaign_id,'version' value r.version,'spot' value r.spot_id,
 'author' value h.author_id,'actor' value r.actor_id,'status' value r.status,
 'updated' value ${iso("updated_ms")},'start' value ${iso("start_ms")},'end' value ${iso("end_ms")},
 'name' value r.name,'publisher' value r.publisher,'placement' value r.placement,
 'category' value r.category,'content' value r.content,'priority' value r.priority,
 'cpm' value r.cpm,'budget' value r.budget,'daily' value r.daily,'pace' value r.pace,
 'cap' value r.cap,'url' value r.url null on null returning clob)`;
