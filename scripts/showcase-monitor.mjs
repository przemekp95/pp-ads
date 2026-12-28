// Fixed, local diagnostic probes. Counts are cumulative per service process.
// A successful scrape does not imply successful playback or settlement.
import { get } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";

const ports = { ads: 4321, stream: 4322, hub: 18093, tv: 18921 };
async function read(service, request) {
  const response = await new Promise((resolve, reject) => {
    request(
      {
        hostname: "127.0.0.1",
        port: ports[service],
        path: service === "tv" ? "/guide" : "/metrics",
        agent: false,
        signal: AbortSignal.timeout(2000),
      },
      resolve,
    ).once("error", reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw Error();
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 32768) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parse(service, text) {
  if (service === "tv") {
    const { edge, now, next } = JSON.parse(text);
    if (
      !Number.isSafeInteger(edge) ||
      edge < 0 ||
      typeof now !== "string" ||
      typeof next !== "string"
    )
      throw Error();
    return { edge };
  }
  const lines = text.split(/\r?\n/);
  function value(prefix) {
    const entries = lines.filter((line) => line.startsWith(prefix));
    if (entries.length !== 1) throw Error();
    const digits = entries[0].slice(prefix.length);
    if (!/^\d+$/.test(digits) || !Number.isSafeInteger(Number(digits)))
      throw Error();
    return Number(digits);
  }
  const count = (kind, status) =>
    value(
      `pp_${kind}_requests_total{service="${service}",status="${status}"} `,
    );
  return {
    http2xx: count("http", "2xx"),
    http5xx: count("http", "5xx"),
    ...(service === "hub"
      ? {}
      : {
          decision2xx: count("decision", "2xx"),
          decision5xx: count("decision", "5xx"),
        }),
    ...(service === "ads"
      ? { snapshotOk: value("pp_outbox_snapshot_ok ") === 1 }
      : {}),
  };
}

export async function sample(request = get) {
  const entries = await Promise.all(
    Object.keys(ports).map(async (service) => {
      const start = performance.now();
      let result;
      try {
        result = { up: true, ...parse(service, await read(service, request)) };
      } catch {
        result = { up: false };
      }
      return [
        service,
        { ...result, ms: Math.round(performance.now() - start) },
      ];
    }),
  );
  const services = Object.fromEntries(entries);
  return {
    at: new Date().toISOString(),
    ok: entries.every(([, value]) => value.up) && services.ads.snapshotOk,
    ...services,
  };
}

if (import.meta.main) {
  const single = process.argv[2] === "--once";
  if (process.argv.length !== (single ? 3 : 2)) {
    console.error("Usage: node scripts/showcase-monitor.mjs [--once]");
    process.exitCode = 2;
  } else {
    for (;;) {
      const row = await sample();
      if (!process.stdout.write(`${JSON.stringify(row)}\n`))
        await once(process.stdout, "drain");
      if (single) {
        process.exitCode = row.ok ? 0 : 1;
        break;
      }
      await sleep(10000);
    }
  }
}
