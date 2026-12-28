import { t } from "./language.js";
import { useCallback, useEffect, useRef, useState } from "react";

type Progress = {
  canWithdraw?: boolean;
  revision: number;
  positionMs: number | null;
};
const key = "pp-stream-history-device";
const marker = "pp-stream-history-privacy";
type Withdrawal = "pending" | "withdrawn";
let tabMarker: Withdrawal | undefined;
function sharedWithdrawal() {
  try {
    const value = localStorage.getItem(marker);
    if (value) return value === "pending" ? "pending" : "withdrawn";
  } catch {
    /* Blocked storage. */
  }
  return tabMarker;
}
function mark(value: Withdrawal) {
  if (typeof window !== "undefined") tabMarker = value;
  try {
    localStorage.setItem(marker, value);
  } catch {
    /* Fall back to the current document. */
  }
}
function forgetDevice() {
  try {
    localStorage.removeItem(key);
  } catch {
    /* No persistent id. */
  }
}
function deviceId() {
  const id = crypto.randomUUID();
  try {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    localStorage.setItem(key, id);
  } catch {
    /* Blocked storage: use an ephemeral id for this player. */
  }
  return id;
}

// Attach only to the VOD program element. Stitched ad timelines have a different clock.
export function trackHistory(
  video: HTMLVideoElement,
  titleId: string,
  device?: string,
  available?: (value: boolean) => void,
) {
  const url = `/api/v1/stream/history/${encodeURIComponent(titleId)}`;
  let stopped = false;
  let withdrawn = false;
  let last = 0;
  let revision = 0;
  function blocked() {
    const state = sharedWithdrawal();
    if (!withdrawn && !state) return false;
    withdrawn = true;
    stop();
    forgetDevice();
    available?.(state === "pending");
    return true;
  }
  async function request(body?: object): Promise<Progress> {
    if (blocked()) throw Error(t("Historia wyłączona", "History disabled"));
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      ...(body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            keepalive: true,
          }
        : {}),
    });
    if (response.status === 403) {
      // A denied read does not acknowledge the database purge.
      if (!sharedWithdrawal()) mark("withdrawn");
      withdrawn = true;
      blocked();
    }
    if (!response.ok)
      throw Error(t("Historia niedostępna", "History unavailable"));
    if (blocked()) throw Error(t("Historia wyłączona", "History disabled"));
    return response.json();
  }
  let pending = Promise.resolve();
  function save() {
    if (stopped || !Number.isFinite(video.currentTime)) return;
    last = video.currentTime;
    const positionMs = Math.round(last * 1000);
    // Serialize pause after an in-flight checkpoint. A stale player must never
    // rebase queued changes on another device's progress or on a deletion.
    pending = pending
      .then(async () => {
        if (blocked()) return;
        revision = (await request({ revision, device, positionMs })).revision;
      })
      .catch(stop);
  }
  function tick() {
    if (!video.paused && Math.abs(video.currentTime - last) >= 15) save();
  }
  function stop() {
    stopped = true;
    video.removeEventListener("loadedmetadata", resume);
    video.removeEventListener("timeupdate", tick);
    video.removeEventListener("pause", save);
  }
  let seconds = 0;
  function resume() {
    if (stopped || blocked()) return;
    if (seconds > 0 && seconds < video.duration) video.currentTime = seconds;
    last = video.currentTime;
    video.addEventListener("timeupdate", tick);
    video.addEventListener("pause", save);
  }
  const ready = request()
    .then((progress) => {
      if (stopped || blocked()) return;
      available?.(progress.canWithdraw === true);
      if (blocked()) return;
      device ??= deviceId();
      if (blocked()) return;
      revision = progress.revision;
      seconds = (progress.positionMs ?? 0) / 1000;
      if (video.readyState >= 1) resume();
      else video.addEventListener("loadedmetadata", resume, { once: true });
    })
    .catch(stop);
  async function remove() {
    stop();
    await pending;
    const current = await request();
    await request({ revision: current.revision, positionMs: null });
    forgetDevice();
  }
  async function withdraw() {
    mark("pending");
    withdrawn = true;
    stop();
    forgetDevice();
    const response = await fetch("/api/v1/stream/history/privacy/withdraw", {
      method: "POST",
      signal: AbortSignal.timeout(5000),
      keepalive: true,
    });
    if (!response.ok || (await response.json()).withdrawn !== true)
      throw Error("Nie potwierdzono wycofania");
    mark("withdrawn");
    forgetDevice();
    available?.(false);
  }
  return { ready, stop, remove, withdraw };
}

export function useHistory(video: HTMLVideoElement | null, titleId: string) {
  return useViewerHistory(video, titleId).remove;
}
export function useViewerHistory(
  video: HTMLVideoElement | null,
  titleId: string,
) {
  const [available, setAvailable] = useState(false);
  const current = useRef<ReturnType<typeof trackHistory> | null>(null);
  useEffect(() => {
    setAvailable(false);
    if (!video || !titleId) return;
    const player = trackHistory(video, titleId, undefined, setAvailable);
    current.current = player;
    return () => {
      current.current = null;
      player.stop();
    };
  }, [video, titleId]);
  const remove = useCallback(async () => {
    if (!current.current) throw Error("Brak odtwarzacza");
    await current.current.remove();
  }, []);

  const withdraw = useCallback(async () => {
    if (!current.current) throw Error("Brak odtwarzacza");
    await current.current.withdraw();
  }, []);
  return { remove, withdraw: available ? withdraw : undefined };
}
