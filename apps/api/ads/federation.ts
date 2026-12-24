import { missingObjects } from "./bootstrap.js";
import { createHash, randomBytes } from "node:crypto";
import {
  Controller,
  Post,
  Get,
  Res,
  Req,
  HttpCode,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { Actor } from "./house-rules.js";
import { transaction } from "./db.js";

export async function migrateFederation() {
  await transaction(async (c) => {
    const create = await missingObjects(c);
    await create(`create table if not exists pp_member (
principal_id varchar2(64) primary key,
issuer varchar2(256) not null, subject_id varchar2(128) not null,
tenant_id varchar2(64) not null, actor_role varchar2(16) not null check(actor_role in ('author','reviewer')),
enabled number(1) default 1 not null check(enabled in (0,1)),
unique(issuer,subject_id))`);
    await create(`create table if not exists pp_login (
digest varchar2(64) primary key, principal_id varchar2(64) references pp_member(principal_id) not null,
tenant_id varchar2(64) not null, actor_role varchar2(16) not null,
stage varchar2(8) not null check(stage in ('code','session')), expires timestamp with time zone not null)`);
    await create(
      "create index if not exists pp_login_owner on pp_login(principal_id)",
    );
    // Reverting a directory change must not restore old grants or sessions.
    await create(`create trigger if not exists pp_login_invalidate
after update of actor_role, tenant_id, enabled, issuer, subject_id on pp_member
for each row
when (old.actor_role <> new.actor_role or old.tenant_id <> new.tenant_id
   or old.enabled <> new.enabled or old.issuer <> new.issuer
   or old.subject_id <> new.subject_id)
begin
  delete from pp_login where principal_id = :old.principal_id;
end;`);
  });
}

const secret = () => randomBytes(32).toString("hex");
function digest(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw new UnauthorizedException();
  return createHash("sha256").update(value).digest("hex");
}
function local() {
  if (process.env.PP_PROFILE !== "local") throw new UnauthorizedException();
}

// Server-side adapter boundary. Never accept these attributes from a request body.
export async function issueGrant(actor: {
  issuer: string;
  user: string;
  tenant: string;
  role: Actor;
}) {
  local();
  const code = secret();
  return transaction(async (c) => {
    // Serialize issuance with revocation, including revoke followed by re-enable.
    const membership = await c.execute<[string]>(
      "select principal_id from pp_member where issuer=:issuer and subject_id=:subject for update wait 2",
      { issuer: actor.issuer, subject: actor.user },
    );
    const principal = membership.rows?.[0]?.[0];
    if (!principal) throw new UnauthorizedException();
    await c.execute(
      "delete from pp_login where principal_id=:principal and expires<=systimestamp",
      { principal },
    );
    const result = await c.execute(
      `insert into pp_login(digest,principal_id,tenant_id,actor_role,stage,expires)
 select :digest,principal_id,tenant_id,actor_role,'code',systimestamp+interval '10' second from pp_member
 where enabled=1 and issuer=:issuer and subject_id=:subject and tenant_id=:tenant and actor_role=:grantRole`,
      {
        digest: digest(code),
        issuer: actor.issuer,
        subject: actor.user,
        tenant: actor.tenant,
        grantRole: actor.role,
      },
    );
    if (result.rowsAffected !== 1) throw new UnauthorizedException();
    return code;
  });
}

export async function revokeMember(issuer: string, user: string) {
  local();
  await transaction(async (c) => {
    const params = { issuer, subject: user };
    await c.execute(
      "update pp_member set enabled=0 where issuer=:issuer and subject_id=:subject",
      params,
    );
    await c.execute(
      "delete from pp_login where principal_id in (select principal_id from pp_member where issuer=:issuer and subject_id=:subject)",
      params,
    );
  });
}

const binding = `m.principal_id=l.principal_id and m.enabled=1 and m.tenant_id=l.tenant_id and m.actor_role=l.actor_role`;
const cookieName = (request: Request) => `ppSession${request.socket.localPort}`;
function cookie(request: Request) {
  const prefix = cookieName(request) + "=";
  const entries = request.headers.cookie
    ?.split(/;\s*/)
    .filter((value) => value.startsWith(prefix));
  if (entries?.length !== 1) throw new UnauthorizedException();
  return digest(entries[0].slice(prefix.length));
}
export function federationPrincipal(request: Request) {
  local();
  const hash = cookie(request);
  return transaction(async (c) => {
    const result = await c.execute<[string, string, Actor]>(
      `select m.principal_id,m.tenant_id,m.actor_role from pp_login l join pp_member m on ${binding}
where l.digest=:hash and l.stage='session' and l.expires>systimestamp`,
      { hash },
    );
    const row = result.rows?.[0];
    if (!row) throw new UnauthorizedException();
    return { id: row[0], tenant: row[1], role: row[2] };
  });
}
const options = {
  httpOnly: true,
  sameSite: "strict",
  path: "/api/v1",
} as const;
@Controller("api/v1/federation")
export class Federation {
  @Post("finish")
  @HttpCode(204)
  async finish(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    local();
    const hash = digest(response.locals.verifiedGrant);
    const sid = secret();
    await transaction(async (c) => {
      const result = await c.execute(
        `update pp_login l set digest=:sid, stage='session',expires=systimestamp+interval '60' second
 where digest=:hash and stage='code' and expires>systimestamp and exists(select 1 from pp_member m where ${binding})`,
        { hash, sid: digest(sid) },
      );
      if (result.rowsAffected !== 1) throw new UnauthorizedException();
    });
    response.cookie(cookieName(request), sid, { ...options, maxAge: 60000 });
  }
  @Get("session") session(@Req() request: Request) {
    return federationPrincipal(request);
  }
  @Post("logout")
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    local();
    const hash = cookie(request);
    await transaction((c) =>
      c.execute("delete from pp_login where digest=:hash and stage='session'", {
        hash,
      }),
    );
    response.clearCookie(cookieName(request), options);
  }
}
