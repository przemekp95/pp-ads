import db from "oracledb";
import { once } from "node:events";
import { blockReceipt } from "./oracle-compat-proof.mjs";

// IPC only. Never accept an externally configured service or Oracle endpoint.
const [{ login, issuer }] = await once(process, "message");
if (!/^127\.0\.0\.1:\d+\/FREEPDB1$/.test(login.connectString))
  throw Error("loopback only");
process.env.ISSUER_KEY = issuer;
process.env.PP_PROFILE = "local";
const { createHttp } = await import(process.cwd() + "/dist/apps/api/main.js");
const pool = await db.createPool({
  user: "PP_DEMO",
  ...login,
  poolMin: 1,
  poolMax: 1,
});
const app = await createHttp("ads");
await app.listen(0, "127.0.0.1");
process.on("message", async (command) => {
  if (command === "arm") {
    blockReceipt(db.Connection, () => process.send("committed"));
    process.send("armed");
  } else if (command === "close") {
    await app.close();
    await pool.close(0);
    process.disconnect();
  }
});
process.send(await app.getUrl());
