import { duration } from "./duration.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const context = new AsyncLocalStorage<{
  trace: string;
  flags: string;
  service: string;
  span: string;
}>();
const parent = /^00-((?!0{32})[0-9a-f]{32})-(?!0{16})[0-9a-f]{16}-(0[01])$/;

function id(size: number) {
  let value: string;
  do {
    value = randomBytes(size).toString("hex");
  } while (/^0+$/.test(value));
  return value;
}
function emitSpan(line: string) {
  try {
    console.info(line);
  } catch {
    // Diagnostic sink failure must not change playback or delivery.
  }
}

export function traceHeaders() {
  const { trace, flags } = context.getStore() ?? { trace: id(16), flags: "00" };
  const span = id(8);
  const ctx = context.getStore();
  if (ctx && flags === "01" && process.env.PP_PROOF === "1")
    emitSpan(
      JSON.stringify({
        service: ctx.service,
        kind: "client",
        trace,
        parent: ctx.span,
        span,
      }),
    );
  return {
    traceparent: `00-${trace}-${span}-${flags}`,
    "X-Request-Id": trace,
  };
}

export function telemetry(
  service: "ads" | "stream" | "demo",
  pod: boolean,
  localMetrics?: () => Promise<string>,
) {
  const counts = [0, 0, 0, 0, 0];
  const decisions = counts.slice();
  const latency =
    service !== "demo" && !pod ? duration("pp_decision", service) : undefined;
  function counters(name: string, values: number[]) {
    return (
      `# TYPE ${name} counter\n` +
      values
        .map(
          (value, i) =>
            `${name}{service="${service}",status="${i + 1}xx"} ${value}\n`,
        )
        .join("")
    );
  }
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
      res.write(counters("pp_http_requests_total", counts));
      if (latency) {
        res.write(counters("pp_decision_requests_total", decisions));
        res.write(latency.text());
      }
      if (service !== "demo" && localMetrics)
        void localMetrics().then(
          (body) => res.end(body),
          () => res.end(),
        );
      else res.end();
      return;
    }
    const start =
      latency &&
      req.method === "POST" &&
      /^\/api\/v1\/decisions\/?(?:\?|$)/i.test(req.url ?? "")
        ? performance.now()
        : undefined;
    const header = req.headers.traceparent;
    const match = typeof header === "string" ? parent.exec(header) : null;
    const trace = match?.[1] ?? id(16);
    const flags = match?.[2] ?? "00";
    const span = id(8);
    context.run({ trace, flags, span, service }, () => {
      res.setHeader("traceparent", `00-${trace}-${span}-${flags}`);
      res.setHeader("X-Request-Id", trace);
      res.once("finish", () => {
        if (flags === "01" && process.env.PP_PROOF === "1")
          emitSpan(
            JSON.stringify({
              service,
              kind: "server",
              trace,
              parent: match?.[0].slice(36, 52),
              span,
              status: res.statusCode,
            }),
          );
        const index = Math.floor(res.statusCode / 100) - 1;
        if (index >= 0 && index < counts.length) {
          counts[index]++;
          if (start !== undefined) {
            decisions[index]++;
            latency?.observe(performance.now() - start);
          }
        }
      });
      next();
    });
  };
}

// A trusted dispatcher supplies the same W3C parent on every delivery attempt.
export async function traceDelivery<
  T extends { result: number | "timeout" | "schema" },
>(
  header: string | undefined,
  attempt: number,
  send: () => Promise<T>,
): Promise<T> {
  const match = header && parent.exec(header);
  if (!match || match[2] !== "01" || process.env.PP_PROOF !== "1")
    return send();
  const trace = match[1],
    span = id(8);
  return context.run(
    { trace, span, flags: "01", service: "stream" },
    async () => {
      let status: string | number = "error";
      try {
        const reply = await send();
        if (
          typeof reply.result === "number" ||
          reply.result === "timeout" ||
          reply.result === "schema"
        )
          status = reply.result;
        return reply;
      } finally {
        emitSpan(
          JSON.stringify({
            kind: "consumer",
            service: "stream",
            trace,
            span,
            parent: match[0].slice(36, 52),
            attempt,
            status,
          }),
        );
      }
    },
  );
}
