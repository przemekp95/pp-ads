import { UnauthorizedException, ForbiddenException } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { identity, type Actor } from "./house-rules.js";
const issuer = "http://127.0.0.1:18080/realms/pp-ads";
const keys = createRemoteJWKSet(
  new URL(issuer + "/protocol/openid-connect/certs"),
  { timeoutDuration: 2500 },
);
export function mapClaims(payload: JWTPayload): { role: Actor; id: string } {
  const roles = (payload.realm_access as { roles?: unknown })?.roles;
  if (
    payload.tenant_id !== "pp-solutions" ||
    payload.azp !== "pp-panel" ||
    payload.typ !== "Bearer" ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    !Array.isArray(roles) ||
    roles.includes("author") === roles.includes("reviewer")
  )
    throw new ForbiddenException();
  return {
    role: roles.includes("author") ? "author" : "reviewer",
    id: "sso-" + payload.sub,
  };
}
export async function principal(header?: string) {
  if (process.env.PP_PROFILE !== "local") throw new UnauthorizedException();
  if (!header?.startsWith("Bearer ") || !header.includes(".")) {
    const role = identity(header, process.env);
    return { role, id: role };
  }
  let claims: JWTPayload;
  try {
    claims = (
      await jwtVerify(header.slice(7), keys, {
        issuer,
        audience: "pp-ads",
        algorithms: ["RS256"],
        requiredClaims: ["sub", "exp", "iat"],
        maxTokenAge: 60,
      })
    ).payload;
  } catch {
    throw new UnauthorizedException();
  }
  return mapClaims(claims);
}
