import { localDocker } from "./docker.mjs";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import db from "oracledb";

export async function isolatedOracle(onReady) {
  const password = "P" + randomBytes(14).toString("hex");
  const invoke = localDocker({ ...process.env, APP_USER_PASSWORD: password });
  const run = (...args) => invoke(args);
  const id = run(
    "create",
    "--pull=never",
    "-p",
    "127.0.0.1::1521",
    "-e",
    "ORACLE_RANDOM_PASSWORD=yes",
    "-e",
    "APP_USER=PP_DEMO",
    "-e",
    "APP_USER_PASSWORD",
    "gvenzl/oracle-free:23-slim-faststart@sha256:cebd977833411a42170777d8e9ccf616a028a2bb137ae96498354ab6c7510268",
  );
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("unexpected container ID");
  let pool;
  async function close() {
    try {
      await pool?.close(0);
    } finally {
      run("rm", "-f", "-v", id);
    }
  }
  try {
    run("start", id);
    const addr = run("port", id, "1521/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(addr)) throw Error("loopback only");
    for (let n = 0; n < 100; n++) {
      if (
        run(
          "exec",
          id,
          "sh",
          "-c",
          "if healthcheck.sh >/dev/null 2>&1; then echo ready; fi",
        ) === "ready"
      ) {
        pool = await db.createPool({
          user: "PP_DEMO",
          password,
          connectString: addr + "/FREEPDB1",
          poolMin: 1,
          poolMax: 4,
        });
        await onReady?.({ password, connectString: addr + "/FREEPDB1" });
        return close;
      }
      await delay(1000);
    }
    throw Error("isolated Oracle not ready");
  } catch (error) {
    await close();
    throw error;
  }
}
