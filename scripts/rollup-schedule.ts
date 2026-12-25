import { setTimeout as sleep } from "node:timers/promises";

export async function scheduleRollups({
  signal,
  refresh,
  onFailure,
  now = Date.now,
  wait = (ms) => sleep(ms, undefined, { signal }),
}: {
  signal: AbortSignal;
  refresh: (day: string) => Promise<void>;
  onFailure: (day: string) => void;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}) {
  while (!signal.aborted) {
    const start = now();
    let failed = false;
    for (const timestamp of [start, start - 86_400_000]) {
      if (signal.aborted) return;
      const day = new Date(timestamp).toISOString().slice(0, 10);
      try {
        await refresh(day);
      } catch {
        failed = true;
        onFailure(day);
      }
    }
    try {
      await wait(failed ? 30_000 : 300_000);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}
