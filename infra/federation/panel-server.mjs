import { attachLogin } from "./flows.mjs";
import { build } from "vite";
import { extname, resolve } from "node:path";
import { isolatedOracle } from "./oracle.mjs";
import { createHttp } from "./.compiled/apps/api/main.js";
import { migrateHouse } from "./.compiled/apps/api/ads/house-store.js";
import { transaction } from "./.compiled/apps/api/ads/db.js";
import { revokeMember } from "./.compiled/apps/api/ads/federation.js";

export async function startPanel(t, provider) {
  const issuer = provider.issuer;
  process.env.PP_PROFILE = "local";
  const close = await isolatedOracle();
  let api;
  t.after(async () => {
    try {
      await api?.close();
    } finally {
      await close();
    }
  });
  api = await createHttp("ads");
  await migrateHouse();
  await transaction(async (c) => {
    for (const [user, tenant, role] of [
      ["alice", "a", "author"],
      ["bob", "b", "reviewer"],
    ]) {
      await c.execute(
        "insert into pp_member (principal_id,issuer,subject_id,tenant_id,actor_role) values (:principal,:issuer,:subject,:tenant,:grantRole)",
        {
          principal: "proof-" + user,
          issuer,
          subject: user,
          tenant,
          grantRole: role,
        },
      );
    }
  });
  const buildResult = await build({
    root: resolve(import.meta.dirname, "../../apps/admin"),
    configFile: false,
    publicDir: false,
    logLevel: "error",
    build: { write: false },
  });
  const { output } = Array.isArray(buildResult) ? buildResult[0] : buildResult;
  const server = api.getHttpAdapter().getInstance();
  const bridge = attachLogin(server, provider);
  server.use((req, res, next) => {
    if (/^\/api\/(?!v1\/(?:campaigns|federation)(?:\/|$))/i.test(req.path))
      return res.sendStatus(404);
    if (
      /^\/api\/v1\/campaigns(?:\/|$)/i.test(req.path) &&
      req.headers.authorization !== "Bearer pp-session"
    )
      return res.sendStatus(401);
    next();
  });
  for (const asset of output) {
    const path = asset.fileName === "index.html" ? "/" : "/" + asset.fileName;
    server.get(path, (_req, res) =>
      res
        .type(extname(asset.fileName))
        .send(
          asset.type === "chunk"
            ? asset.code
            : asset.fileName === "index.html"
              ? String(asset.source).replace(
                  "<head>",
                  `<head><meta name="pp-login" content="${provider.name}">`,
                )
              : asset.source,
        ),
    );
  }
  await api.listen(0, "127.0.0.1");
  const origin = await api.getUrl();
  bridge.listen(origin);
  return {
    origin,
    callback: bridge.callback,
    revoke: (user) => revokeMember(issuer, user),
  };
}
