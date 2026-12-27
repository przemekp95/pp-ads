import { parseVast, parseVmap } from "../../../packages/contracts/vast.js";
import type { Signed, Result } from "../../../packages/contracts/break.js";
import { post } from "./Playback.js";
import { localPlaylist } from "./HlsPlayer.js";

export async function schedule(signal: AbortSignal) {
  const response = await fetch("/api/v1/stream/vmap/hls", {
    signal,
    redirect: "error",
  });
  if (!response.ok) throw Error();
  return parseVmap(await response.text(), 12).midSeconds;
}
export async function creative(
  signed: Signed,
  selected: Extract<Result, { fill: true }>,
  signal: AbortSignal,
) {
  if (signed.context.evidence !== "csai") throw Error();
  const xml = await (await post("decisions/vast", signed, signal)).text();
  parseVast(xml, location.origin, {
    occurrence: signed.context.occurrence,
    selected,
  });
  const { playlist } = await (await post("stream/spot", signed, signal)).json();
  return new Blob([localPlaylist(playlist, location.origin)], {
    type: "application/vnd.apple.mpegurl",
  });
}
export async function attach(
  video: HTMLVideoElement,
  url: string,
  signal: AbortSignal,
  fail: () => void,
) {
  const { default: Hls } = await import("hls.js");
  signal.throwIfAborted();
  if (!Hls.isSupported()) throw Error();
  const hls = new Hls();
  signal.addEventListener("abort", () => hls.destroy(), { once: true });
  hls.on(Hls.Events.ERROR, (_, error) => {
    if (error.fatal && !signal.aborted) fail();
  });
  hls.loadSource(url);
  hls.attachMedia(video);
}
