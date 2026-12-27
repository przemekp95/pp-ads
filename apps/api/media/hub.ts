import { readFile } from "node:fs/promises";
import { traceHeaders } from "../../../packages/contracts/telemetry.js";
import { isDeepStrictEqual } from "node:util";
import { receive } from "./exchange.js";

export async function receiveViaHub(...args: Parameters<typeof receive>) {
  const local = receive(...args);
  const { source, artwork, tracks } = local.data;
  if (
    [source, artwork, ...tracks].some((asset) => asset.origin !== "synthetic")
  )
    throw Error("Hub requires synthetic assets");
  const [provider, publisher, body] = args;
  return agreement(`preview/${provider}/${publisher}`, body, local);
}

export async function hubEnabled() {
  const route = process.env.PP_HUB_ROUTE;
  if (route === undefined) return false;
  if (
    process.env.PP_PROFILE !== "local" ||
    !/^\.local\/[a-zA-Z0-9_-]+$/.test(route)
  )
    throw Error("Invalid Hub route");
  const mode = (await readFile(route, "utf8")).trim();
  if (mode !== "typescript" && mode !== "java")
    throw Error("Unknown Hub route");
  return mode === "java";
}

export function hubPolicy<T>(
  operation: "notification" | "delivery" | "replay",
  source: string,
  input: object,
  expected: T,
) {
  if (!/^[AB]$/.test(source)) throw Error("Unknown source");
  return agreement(`${operation}/${source}`, JSON.stringify(input), expected);
}

async function agreement<T>(path: string, body: string, local: T): Promise<T> {
  const host =
    process.env.PP_PROFILE === "local" && process.env.PP_BIND_POD === "1"
      ? "pp-hub"
      : "127.0.0.1";
  const response = await fetch(`http://${host}:18093/v1/${path}`, {
    method: "POST",
    headers: { ...traceHeaders(), "Content-Type": "application/json" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (
    response.status !== 200 ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    await response.body?.cancel();
    throw Error("Hub rejected request");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 131072) throw Error("Oversized Hub response");
    chunks.push(chunk);
  }
  const responseBody = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  if (!isDeepStrictEqual(responseBody, local))
    throw Error("Hub contract mismatch");
  return responseBody;
}
