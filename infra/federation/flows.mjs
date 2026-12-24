import { flows } from "./sessions.mjs";
import { issueGrant } from "./.compiled/apps/api/ads/federation.js";

export function attachLogin(server, provider) {
  const pending = flows();
  let origin;
  const cookie = "ppFlow";
  const settings = {
    httpOnly: true,
    sameSite: "strict",
    path: "/api/v1/federation",
  };
  server.post("/api/v1/federation/start", async (req, res) => {
    try {
      const { state, cookie: value } = pending.begin();
      const url = await provider.login(state);
      res.cookie(cookie, value, { ...settings, maxAge: 60000 }).json({ url });
    } catch {
      res.sendStatus(401);
    }
  });
  server.post("/api/v1/federation/finish", (req, res, next) => {
    try {
      const keys = req.headers.cookie
        ?.split(/;\s*/)
        .filter((x) => x.startsWith(cookie + "="));
      if (keys?.length !== 1) throw Error();
      res.clearCookie(cookie, settings);
      res.locals.verifiedGrant = pending.take(
        keys[0].slice(cookie.length + 1),
        req.headers["x-pp-callback"],
      );
      next();
    } catch {
      res.sendStatus(401);
    }
  });
  return {
    listen(url) {
      origin = url;
    },
    async callback(res, state, verify) {
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-store");
      try {
        const returned = await pending.complete(state, async () => {
          const actor = await verify();
          return issueGrant({ ...actor, issuer: provider.issuer });
        });
        res
          .writeHead(303, { location: origin + "/#federation=" + returned })
          .end();
      } catch {
        res.writeHead(401).end();
      }
    },
  };
}
