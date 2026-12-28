import { localDocker } from "./docker.mjs";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import db from "oracledb";

import { once } from "node:events";
import {
  existsSync,
  closeSync,
  openSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import { homedir } from "node:os";
import { execFileSync, spawn } from "node:child_process";

const image =
  "gvenzl/oracle-free:23-slim-faststart@sha256:cebd977833411a42170777d8e9ccf616a028a2bb137ae96498354ab6c7510268";

// MemAvailable is in KiB. The Faststart seed occupies about 3 GiB.
// Keep the 12 GiB runner on tmpfs too, with less headroom for growth.
export function oracleMemory(available) {
  if (available >= 37 * 1024 ** 2) return { data: 24, memory: 29 };
  if (available >= 7 * 1024 ** 2) return { data: 6, memory: 9 };
  throw Error("Oracle RAM requires at least 7 GiB available");
}

async function reserveOracle(cache, descriptors) {
  function lockFile(name) {
    const fd = openSync(cache + "/pp-oracle-" + name + ".lock", "a+", 0o600);
    descriptors.push(fd);
    return fd;
  }
  const fd = lockFile("benchmark");
  const gate = homedir() + "/.local/bin/pp-oracle-gate";
  if (existsSync(gate)) {
    // The coordinator locks our descriptors, retained until Oracle cleanup.
    const slots = [lockFile("ram-0"), lockFile("ram-1")];
    const child = spawn(gate, ["oracle-fd"], {
      stdio: ["ignore", "pipe", "inherit", fd, ...slots],
    });
    let size = "";
    child.stdout.on("data", (chunk) => {
      size += chunk;
    });
    const [code] = await once(child, "close");
    if (code !== 0 || !["29", "9"].includes(size.trim()))
      throw Error("No Oracle RAM reservation");
    return { data: Number(size) === 29 ? 24 : 6, memory: Number(size) };
  }
  // Standalone environments (including the isolated CI guest) have no host coordinator.
  execFileSync("flock", ["-n", "3"], {
    stdio: ["ignore", "ignore", "inherit", fd],
  });
  const available = readFileSync("/proc/meminfo", "utf8").match(
    /^MemAvailable:\s+(\d+)/m,
  );
  return oracleMemory(Number(available?.[1]));
}

export async function isolatedOracle(onReady) {
  const cache = homedir() + "/.cache";
  mkdirSync(cache, { recursive: true });
  const descriptors = [];
  try {
    const limits = await reserveOracle(cache, descriptors);
    const close = await startOracle(onReady, limits);
    let closed = false;
    return async () => {
      if (closed) return;
      closed = true;
      try {
        await close();
      } finally {
        for (const fd of descriptors) closeSync(fd);
      }
    };
  } catch (error) {
    for (const fd of descriptors) closeSync(fd);
    throw error;
  }
}

async function startOracle(onReady, { data, memory }) {
  const password = "P" + randomBytes(14).toString("hex");
  const invoke = localDocker(
    { ...process.env, APP_USER_PASSWORD: password },
    (bin, args, opts) =>
      execFileSync(bin, args, opts.input ? { ...opts, timeout: 120000 } : opts),
  );
  const run = (...args) => invoke(args);
  const id = run(
    "create",
    "--pull=never",
    "--name",
    "pp-isolated-ram-" + randomBytes(6).toString("hex"),
    "--tmpfs",
    `/opt/oracle/oradata:rw,size=${data}g,uid=54321,gid=54321,mode=0770`,
    `--memory=${memory}g`,
    `--memory-swap=${memory}g`,
    "--entrypoint",
    "sh",
    "-p",
    "127.0.0.1::1521",
    "-e",
    "ORACLE_RANDOM_PASSWORD=yes",
    "-e",
    "APP_USER=PP_DEMO",
    "-e",
    "APP_USER_PASSWORD",
    image,
    "-ec",
    "for i in $(seq 1 150); do if test -f /opt/oracle/oradata/.seeded; then exec container-entrypoint.sh; fi; sleep 1; done; exit 1",
  );
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("unexpected container ID");
  let pool;
  async function close() {
    try {
      const current = pool;
      pool = undefined;
      await current?.close(0);
    } finally {
      run("rm", "-f", "-v", id);
    }
  }
  try {
    run("start", id);
    run(
      "exec",
      id,
      "sh",
      "-ec",
      'grep -q " /opt/oracle/oradata tmpfs " /proc/mounts && test "$(cat /sys/fs/cgroup/memory.swap.max)" = 0',
    );
    invoke.seedOracle(image, id);
    run("exec", id, "touch", "/opt/oracle/oradata/.seeded");
    const addr = run("port", id, "1521/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(addr)) throw Error("loopback only");
    async function ready() {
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
          return;
        }
        await delay(1000);
      }
      throw Error("isolated Oracle not ready");
    }
    async function restart() {
      if (!pool || pool.connectionsInUse)
        throw Error("release isolated Oracle connections before restart");
      const previous = pool;
      pool = undefined;
      await previous.close(0);
      const output = invoke(
        ["exec", "-i", id, "sqlplus", "-s", "-L", "/", "as", "sysdba"],
        `
whenever oserror exit failure rollback
whenever sqlerror exit failure rollback
set heading off feedback off pagesize 0
select 'STAMP='||to_char(startup_time,'YYYY-MM-DD HH24:MI:SS') from v$instance;
shutdown immediate
startup
select 'STAMP='||to_char(startup_time,'YYYY-MM-DD HH24:MI:SS') from v$instance;
alter system register;
exit success
`,
      );
      const stamps = Array.from(
        output.matchAll(
          /^STAMP=(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})[ \t]*$/gm,
        ),
        (m) => m[1],
      );
      if (stamps.length !== 2 || stamps[0] === stamps[1])
        throw Error("isolated Oracle startup change not verified");
      await ready();
      return { before: stamps[0], after: stamps[1] };
    }
    await ready();
    // Existing callers spread login settings into pool options or send via IPC.
    const login = { password, connectString: addr + "/FREEPDB1" };
    Object.defineProperty(login, "restart", { value: restart });
    await onReady?.(login);
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}
