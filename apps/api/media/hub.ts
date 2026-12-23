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
  const host =
    process.env.PP_PROFILE === "local" && process.env.PP_BIND_POD === "1"
      ? "pp-hub"
      : "127.0.0.1";
  const response = await fetch(
    `http://${host}:18093/v1/preview/${provider}/${publisher}`,
    {
      method: "POST",
      headers: { ...traceHeaders(), "Content-Type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    },
  );
  if (
    response.status !== 200 ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    await response.body?.cancel();
    throw Error("Hub rejected preview");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 131072) throw Error("Oversized Hub preview");
    chunks.push(chunk);
  }
  const preview = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  if (!isDeepStrictEqual(preview, local)) throw Error("Hub contract mismatch");
  return local;
}
