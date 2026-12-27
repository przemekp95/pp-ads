import { useCallback, useEffect, useRef } from "react";

type Progress = { revision: number; positionMs: number | null };
const key = "pp-stream-history-device";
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
  device: string,
) {
  const url = `/api/v1/stream/history/${encodeURIComponent(titleId)}`;
  let stopped = false;
  let last = 0;
  let revision = 0;
  async function request(body?: object): Promise<Progress> {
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
    if (!response.ok) throw Error("Historia niedostępna");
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
    if (stopped) return;
    if (seconds > 0 && seconds < video.duration) video.currentTime = seconds;
    last = video.currentTime;
    video.addEventListener("timeupdate", tick);
    video.addEventListener("pause", save);
  }
  const ready = request()
    .then((progress) => {
      if (stopped) return;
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
    try {
      localStorage.removeItem(key);
    } catch {
      /* No persistent id. */
    }
  }
  return { ready, stop, remove };
}

export function useHistory(video: HTMLVideoElement | null, titleId: string) {
  const current = useRef<ReturnType<typeof trackHistory> | null>(null);
  useEffect(() => {
    if (!video || !titleId) return;
    const player = trackHistory(video, titleId, deviceId());
    current.current = player;
    return () => {
      current.current = null;
      player.stop();
    };
  }, [video, titleId]);
  return useCallback(async () => {
    if (!current.current) throw Error("Brak odtwarzacza");
    await current.current.remove();
  }, []);
}
