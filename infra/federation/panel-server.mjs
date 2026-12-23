import { sessions } from "./sessions.mjs";
import express from "express";
import { build } from "vite";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { tsImport } from "tsx/esm/api";
const { fields } = await tsImport(
  "../../apps/api/ads/house-rules.ts",
  import.meta.url,
);

export async function startPanel(t) {
  const app = express();
  const [{ output }] = await build({
    root: import.meta.dirname,
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    publicDir: false,
    logLevel: "error",
    resolve: {
      alias: { "./sso.js": join(import.meta.dirname, "panel-adapter.mjs") },
    },
    build: {
      write: false,
      lib: {
        entry: join(import.meta.dirname, "panel-entry.mjs"),
        formats: ["es"],
      },
      rollupOptions: { external: [] },
    },
  });
  const script = output.find(
    (asset) => asset.type === "chunk" && asset.isEntry,
  ).code;
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const auth = sessions();
  const drafts = new Map();
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      req.headers.host !==
        server.address().address + ":" + server.address().port ||
      (req.method === "POST" && req.headers.origin !== origin)
    )
      return res.sendStatus(403);
    next();
  });
  app.use(express.json({ limit: "4kb" }));
  const cookie = "ppProof" + server.address().port;
  const session = (req) =>
    req.headers.cookie
      ?.split("; ")
      .find((s) => s.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
  const options = { httpOnly: true, sameSite: "strict", path: "/" };
  app.post("/redeem", (req, res) => {
    const sid = auth.open(req.body?.code);
    if (!sid) return res.sendStatus(401);
    res.cookie(cookie, sid, options).sendStatus(204);
  });
  app.post("/logout", (req, res) => {
    auth.close(session(req));
    res.clearCookie(cookie, options).sendStatus(204);
  });
  app.get(["/", "/signed-out"], (_req, res) =>
    res
      .type("html")
      .send(
        '<!doctype html><meta charset="UTF-8"><div id="panel"></div><script type="module" src="/panel.js"></script>',
      ),
  );
  app.get("/panel.js", (_req, res) => res.type("js").send(script));
  // Isolated test fixture. One synthetic draft slot per tenant, no database.
  app.all("/api/v1/campaigns", (req, res) => {
    const actor = auth.read(session(req));
    if (!actor || req.headers.authorization !== "Bearer panel")
      return res.sendStatus(401);
    const draft = drafts.get(actor.tenant);
    if (req.method === "GET") return res.json(draft ? [draft] : []);
    if (req.method !== "POST" || actor.role !== "author")
      return res.sendStatus(403);
    if (draft) return res.sendStatus(409);
    try {
      const item = {
        ...fields(req.body),
        id: randomUUID(),
        version: 1,
        status: "draft",
        author: actor.user,
      };
      drafts.set(actor.tenant, item);
      return res.status(201).json(item);
    } catch {
      return res.sendStatus(400);
    }
  });
  return { origin, auth };
}
