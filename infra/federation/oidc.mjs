import { execFile } from "node:child_process";
import { registerHooks } from "node:module";
import { promisify } from "node:util";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";
import { isolatedOracle } from "./oracle.mjs";
import { startRealm } from "./idp.mjs";

const root = resolve(import.meta.dirname, "../..");
const exec = promisify(execFile);
const sharedApi = "http://127.0.0.1:4317";
const sharedIdp = "http://127.0.0.1:18080";

export async function isolatedOidc(t) {
  const cwd = process.cwd();
  const temp = mkdtempSync(resolve(import.meta.dirname, ".compiled/oidc-"));
  // Express sendFile ignores absolute paths under hidden folders.
  const web = mkdtempSync(resolve(tmpdir(), "pp-oidc-"));
  t.after(() => {
    process.chdir(cwd);
    rmSync(web, { force: true, recursive: true });
    rmSync(temp, { force: true, recursive: true });
  });
  copyFileSync(
    resolve(root, "tests/sso-login.mjs"),
    resolve(temp, "sso-login.mjs"),
  );
  process.chdir(web);
  mkdirSync(".local", { mode: 0o700 });
  const reservation = createServer();
  t.after(() => {
    if (reservation.listening) reservation.close();
  });
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  const origin = "http://127.0.0.1:" + port;
  async function script(path, idp) {
    const original = readFileSync(resolve(root, path), "utf8");
    if (!original.includes(sharedApi)) throw Error("unexpected panel origin");
    const source = original
      .replaceAll(sharedApi, origin)
      .replaceAll(sharedIdp, idp);
    writeFileSync(resolve(temp, "run.mjs"), source, { mode: 0o600 });
    try {
      const { stdout } = await exec(
        process.execPath,
        [resolve(temp, "run.mjs")],
        {
          timeout: 60000,
        },
      );
      if (stdout) t.diagnostic(stdout.trim());
    } catch (error) {
      const location = error.stderr?.match(
        /(?:run|sso-login)\.mjs:\d+:\d+/,
      )?.[0];
      throw Error(path + " failed " + (location ?? ""));
    }
  }
  await script("infra/keycloak/realm.mjs", "");
  const realm = JSON.parse(readFileSync(".local/pp-ads-realm.json", "utf8"));
  const idp = "http://" + (await startRealm(t, realm));
  const close = await isolatedOracle();
  let api;
  t.after(async () => {
    try {
      await api?.close();
    } finally {
      await close();
    }
  });
  const issuer = idp + "/realms/pp-ads";
  for (let n = 0; n < 60; n++) {
    const response = await fetch(issuer + "/.well-known/openid-configuration", {
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    }).catch(() => null);
    if (response?.ok && (await response.json()).issuer === issuer) break;
    if (n === 59) throw Error("OIDC discovery failed");
    await delay(500);
  }
  function substitute(source) {
    if (!source.includes(sharedIdp)) throw Error("unexpected Keycloak issuer");
    return source.replaceAll(sharedIdp, idp);
  }
  const principal = new URL(
    "./.compiled/apps/api/ads/principal.js",
    import.meta.url,
  );
  const hook = registerHooks({
    load(url, ctx, next) {
      const result = next(url, ctx);
      if (url !== principal.href) return result;
      return { ...result, source: substitute(result.source.toString()) };
    },
  });
  process.env.PP_PROFILE = "local";
  process.env.PP_DB_CONNECT = "disabled"; // Disallow secondary connections, including Stream.
  try {
    const { createHttp } = await import("./.compiled/apps/api/main.js");
    const { migrate, migrateAds, migrateHouse, migrateDecisions } =
      await import("./.compiled/apps/api/ads/index.js");
    await migrate();
    await migrateAds();
    await migrateHouse();
    await migrateDecisions();
    api = await createHttp("demo");
    api.use("/api/stream", (_req, res) => res.sendStatus(404));
  } finally {
    hook.deregister();
  }
  await build({
    root: resolve(root, "apps/admin"),
    configFile: false,
    publicDir: false,
    logLevel: "error",
    plugins: [
      {
        name: "isolated-oidc",
        enforce: "pre",
        transform(source, path) {
          if (path === resolve(root, "apps/admin/sso.ts"))
            return substitute(source);
        },
      },
    ],
    build: { outDir: resolve(web, "dist/web") },
  });
  await new Promise((resolve) => reservation.close(resolve));
  await api.listen(port, "127.0.0.1");
  return (name) => script("tests/" + name, idp);
}
