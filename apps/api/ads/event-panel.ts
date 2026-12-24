import { pageWindow, sequenceCursor } from "./page-window.js";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import type db from "oracledb";
import { principal } from "./principal.js";
import { federationPrincipal } from "./federation.js";
import { page, type Actor } from "./house-rules.js";
import { withConnection, transaction } from "./db.js";
import { oracleMillis } from "./clock.js";

type Operator = { tenant: string; role: Actor; id: string };
async function operator(req: Request): Promise<Operator> {
  const header = req.headers.authorization;
  return header === "Bearer pp-session"
    ? federationPrincipal(req)
    : { ...(await principal(header)), tenant: "pp-solutions" };
}
function checkId(id: string) {
  if (!/^[a-zA-Z0-9:_-]{1,160}$/.test(id)) throw new BadRequestException();
}
export async function readEvents(
  c: db.Connection,
  tenant: string,
  offset: number,
  status?: string,
  after?: string,
) {
  if (
    status !== undefined &&
    !["pending", "processing", "retry", "done", "dead"].includes(status)
  )
    throw new BadRequestException();
  const window = pageWindow(offset, after);
  const base = `select event_id,status,attempts,created_ms,event_type,campaign_id from ad_outbox
 where tenant_id=:tenant ${status ? "and status=:state" : ""}`;
  const order = " order by created_ms desc,event_id desc";
  const cap = " fetch next 21 rows only";
  const binds = {
    tenant,
    ...window.binds,
    ...(status ? { state: status } : {}),
  };
  const anchor = after?.match(/^(\d{1,16}):([a-zA-Z0-9:_-]{1,160})$/);
  if (after && (!anchor || !Number.isSafeInteger(Number(anchor[1]))))
    throw new BadRequestException();
  // Two bounded index ranges avoid walking a large group of timestamp ties.
  const query = anchor
    ? `select * from (
  select * from (${base} and created_ms=:ms and event_id<:lastId${order}${cap})
  union all
  select * from (${base} and created_ms<:ms${order}${cap})
  )${order}${cap}`
    : base + order + window.sql + cap;
  const { rows = [] } = await c.execute<
    [string, string, number, number, string, string]
  >(
    query,
    anchor ? { ...binds, ms: Number(anchor[1]), lastId: anchor[2] } : binds,
  );
  return {
    more: rows.length > 20,
    items: rows
      .slice(0, 20)
      .map(([id, status, attempts, created, type, campaign]) => ({
        id,
        status,
        attempts,
        created,
        type,
        campaign,
      })),
  };
}
export async function readHistory(
  c: db.Connection,
  tenant: string,
  id: string,
  offset: number,
  after?: string,
) {
  checkId(id);
  const window = pageWindow(offset, after);
  const { rows = [] } = await c.execute<
    [string, string, number, number, string | null, string | null]
  >(
    `select to_char(h.seq),h.action,h.at_ms,h.attempt,h.actor,h.reason
 from ad_event_history h join ad_outbox o on o.event_id=h.event_id
 where o.tenant_id=:tenant and o.event_id=:id
 ${after ? "and h.seq<to_number(:anchor)" : ""} order by h.seq desc${window.sql} fetch next 21 rows only`,
    {
      tenant,
      id,
      ...window.binds,
      ...(after ? { anchor: sequenceCursor(after) } : {}),
    },
  );
  return {
    more: rows.length > 20,
    items: rows
      .slice(0, 20)
      .map(([seq, action, at, attempt, actor, reason]) => ({
        seq,
        action,
        at,
        attempt,
        actor,
        reason,
      })),
  };
}
export async function replayEvent(
  c: db.Connection,
  user: Operator,
  id: string,
  body: unknown,
) {
  if (user.role !== "reviewer") throw new ForbiddenException();
  checkId(id);
  if (
    !body ||
    typeof body !== "object" ||
    !("reason" in body) ||
    !("deadSeq" in body) ||
    Object.keys(body).length !== 2
  )
    throw new BadRequestException();
  const { reason, deadSeq } = body;
  if (
    typeof reason !== "string" ||
    !reason.trim() ||
    Buffer.byteLength(reason) > 500 ||
    typeof deadSeq !== "string" ||
    !/^[1-9]\d{0,37}$/.test(deadSeq)
  )
    throw new BadRequestException();
  // Match this specific failed delivery cycle, including after a lost HTTP response.
  const changed = await c.execute(
    `update ad_outbox set status='pending',attempts=0,next_ms=${oracleMillis},
 owner_token=null,lease_ms=null,last_error=null
 where tenant_id=:tenant and event_id=:id and status='dead'
 and :deadSeq=(select to_char(max(seq)) from ad_event_history where event_id=:id and action='dead')`,
    { tenant: user.tenant, id, deadSeq },
  );
  if (changed.rowsAffected !== 1) throw new ConflictException();
  await c.execute(
    `insert into ad_event_history(event_id,action,at_ms,attempt,actor,reason)
 values(:id,'replay',${oracleMillis},0,:actor,:reason)`,
    { id, actor: user.id, reason: reason.trim() },
  );
  return { id, status: "pending" };
}

@Controller("api/v1/events")
export class EventPanelController {
  @Get()
  @Header("Cache-Control", "no-store")
  async list(
    @Req() req: Request,
    @Query("offset") offset?: string,
    @Query("after") after?: string,
    @Query("status") status?: string,
  ) {
    const user = await operator(req);
    const [start] = page(offset);
    return {
      ...(await withConnection((c) =>
        readEvents(c, user.tenant, start, status, after),
      )),
      canReplay: user.role === "reviewer",
    };
  }
  @Get(":id/history")
  @Header("Cache-Control", "no-store")
  async history(
    @Req() req: Request,
    @Param("id") id: string,
    @Query("offset") offset?: string,
    @Query("after") after?: string,
  ) {
    const user = await operator(req);
    const [start] = page(offset);
    return withConnection((c) => readHistory(c, user.tenant, id, start, after));
  }
  @Post(":id/replay")
  async replay(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await operator(req);
    return transaction((c) => replayEvent(c, user, id, body));
  }
}
