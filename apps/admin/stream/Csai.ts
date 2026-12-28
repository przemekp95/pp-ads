import { parseVast, parseVmap } from "../../../packages/contracts/vast.js";
import type { Signed, Result } from "../../../packages/contracts/break.js";
import { post } from "./Playback.js";
import { localPlaylist } from "./HlsPlayer.js";

export async function schedule(signal: AbortSignal, dash = false) {
  const response = await fetch(
    dash ? "/api/v1/stream/vmap" : "/api/v1/stream/vmap/hls",
    {
      signal,
      redirect: "error",
    },
  );
  if (!response.ok) throw Error();
  return parseVmap(await response.text(), dash ? 90 : 12).midSeconds;
}
export async function creative(
  signed: Signed,
  selected: Extract<Result, { fill: true }>,
  signal: AbortSignal,
  dash = false,
) {
  if (signed.context.evidence !== "csai") throw Error();
  const xml = await (await post("decisions/vast", signed, signal)).text();
  parseVast(xml, location.origin, {
    occurrence: signed.context.occurrence,
    selected,
  });
  if (dash) {
    const blob = await (await post("decisions/media", signed, signal)).blob();
    if (blob.type !== "video/webm") throw Error();
    return blob;
  }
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
  position = 0,
) {
  const { default: Hls } = await import("hls.js");
  signal.throwIfAborted();
  if (!Hls.isSupported()) throw Error();
  const hls = new Hls({ startPosition: position });
  signal.addEventListener("abort", () => hls.destroy(), { once: true });
  hls.on(Hls.Events.ERROR, (_, error) => {
    if (error.fatal && !signal.aborted) fail();
  });
  hls.loadSource(url);
  hls.attachMedia(video);
}

export async function attachDash(
  videoElement: HTMLVideoElement,
  signal: AbortSignal,
  fail: () => void,
  position: number,
) {
  const { RxPlayer } = await import("./rx.js");
  signal.throwIfAborted();
  const player = new RxPlayer({ videoElement });
  signal.addEventListener("abort", () => player.dispose(), { once: true });
  player.addEventListener("error", () => {
    if (!signal.aborted) fail();
  });
  const loaded = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(Error("MPD timeout")), 8000);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(Error("Aborted"));
      },
      { once: true },
    );
    player.addEventListener("playerStateChange", (state) => {
      if (state === "LOADED") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  player.loadVideo({
    url: new URL("/media/dash/film.mpd", location.origin).href,
    transport: "dash",
    startAt: { position },
  });
  await loaded;
}
