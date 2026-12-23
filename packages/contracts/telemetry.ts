import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const context = new AsyncLocalStorage<{ trace: string; flags: string }>();
const parent = /^00-((?!0{32})[0-9a-f]{32})-(?!0{16})[0-9a-f]{16}-(0[01])$/;

function id(size: number) {
  let value: string;
  do {
    value = randomBytes(size).toString("hex");
  } while (/^0+$/.test(value));
  return value;
}
export function traceHeaders() {
  const { trace, flags } = context.getStore() ?? { trace: id(16), flags: "00" };
  return {
    traceparent: `00-${trace}-${id(8)}-${flags}`,
    "X-Request-Id": trace,
  };
}

export function telemetry(service: "ads" | "stream" | "demo", pod: boolean) {
  const counts = [0, 0, 0, 0, 0];
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url === "/metrics") {
      if (
        pod ||
        req.method !== "GET" ||
        req.socket.remoteAddress !== "127.0.0.1" ||
        req.socket.localAddress !== "127.0.0.1" ||
        req.headers.host !== `127.0.0.1:${req.socket.localPort}`
      ) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.write("# TYPE pp_http_requests_total counter\n");
      counts.forEach((value, i) => {
        res.write(
          `pp_http_requests_total{service="${service}",status="${i + 1}xx"} ${value}\n`,
        );
      });
      res.end();
      return;
    }
    const header = req.headers.traceparent;
    const match = typeof header === "string" ? parent.exec(header) : null;
    const trace = match?.[1] ?? id(16);
    context.run({ trace, flags: match?.[2] ?? "00" }, () => {
      for (const [key, value] of Object.entries(traceHeaders()))
        res.setHeader(key, value);
      res.once("finish", () => {
        const index = Math.floor(res.statusCode / 100) - 1;
        if (index >= 0 && index < counts.length) counts[index]++;
      });
      next();
    });
  };
}
