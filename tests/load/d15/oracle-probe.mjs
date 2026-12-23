// Diagnostic preload in a private test image only. Never log SQL, binds or headers.
import { AsyncLocalStorage } from "node:async_hooks";
import { Server } from "node:http";
import db from "oracledb";

export function measure(target, method, context) {
  const original = target[method];
  target[method] = async function (...args) {
    const row = context.getStore();
    if (!row) return original.apply(this, args);
    const start = performance.now();
    try {
      return await original.apply(this, args);
    } finally {
      const key = method === "execute" ? "sql" : method;
      if (key === "sql") row.calls++;
      row[key] += performance.now() - start;
    }
  };
}
export function observeEnd(response, record) {
  const close = () => record(true);
  response.once("close", close);
  response.once("finish", () => {
    if (response.listeners("close").includes(close)) {
      response.off("close", close);
      record(false);
    }
  });
}
if (process.env.PP_K6_TIMING === "1") {
  const env = process.env;
  if (
    env.PP_PROFILE !== "local" ||
    env.PP_BIND_POD !== "1" ||
    env.PP_SERVICE !== "ads" ||
    env.PP_DB_CONNECT !== "pp-oracle:1521/FREEPDB1"
  )
    throw Error("Expected local Ads pod");
  const context = new AsyncLocalStorage();
  measure(db, "getConnection", context);
  for (const key of ["execute", "commit"])
    measure(db.Connection.prototype, key, context);
  const emit = Server.prototype.emit;
  let seq = 0;
  Server.prototype.emit = function (event, ...args) {
    const [req, res] = args;
    if (
      event !== "request" ||
      req.method !== "POST" ||
      !/^\/api\/v1\/decisions(\/release)?$/.test(req.url)
    )
      return emit.call(this, event, ...args);
    const start = performance.now();
    const row = {
      seq: ++seq,
      at: Date.now(),
      op: req.url.endsWith("release") ? "release" : "decision",
      getConnection: 0,
      sql: 0,
      calls: 0,
      commit: 0,
    };
    observeEnd(res, (aborted) => {
      console.log(
        "PP_K6",
        JSON.stringify(
          {
            ...row,
            aborted,
            total: performance.now() - start,
            status: res.statusCode,
            bytes: Number(res.getHeader("content-length")),
            gzip: res.getHeader("content-encoding") === "gzip",
            noStore: res.getHeader("cache-control") === "no-store",
          },
          (_, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v),
        ),
      );
    });
    return context.run(row, () => emit.call(this, event, ...args));
  };
}
