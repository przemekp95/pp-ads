import { createHmac, timingSafeEqual } from "node:crypto";

type Timeline = {
  session: string;
  startedAt: number;
  playlist: string;
  breaks: unknown[];
};
export function signTimeline({
  session,
  startedAt,
  playlist,
  breaks,
}: Timeline) {
  const key = process.env.ISSUER_KEY;
  if (!key || !/^[a-f0-9]{64}$/.test(key))
    throw Error("Missing local issuer key");
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update("PP-SSAI-v1\n")
    .update(JSON.stringify([session, startedAt, playlist, breaks]))
    .digest("hex");
}
export function verifyTimeline(data: Timeline & { signature: string }) {
  return (
    typeof data?.signature === "string" &&
    /^[a-f0-9]{64}$/.test(data.signature) &&
    timingSafeEqual(
      Buffer.from(data.signature, "hex"),
      Buffer.from(signTimeline(data), "hex"),
    )
  );
}
