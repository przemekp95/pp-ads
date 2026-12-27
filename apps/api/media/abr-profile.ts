export function ladder(height: number) {
  const heights = [360, 540, 720, 1080].filter((h) => h <= height);
  if (!heights.length) throw Error("ABR_SOURCE_TOO_SMALL");
  return heights;
}

export function boundaries(seconds: number[], durationMs: number) {
  const times = seconds.map((t) => Math.round(t * 1000));
  if (
    times.length !== Math.ceil(durationMs / 2000) ||
    times.some((ms, i) => ms !== 2000 * i)
  )
    throw Error("ABR_KEYFRAME");
  return times;
}

export function checkTiming(
  media: string,
  starts: number[],
  durationMs: number,
) {
  const target = Number(/^#EXT-X-TARGETDURATION:(\d+)$/m.exec(media)?.[1]);
  const durations = Array.from(
    media.matchAll(/^#EXTINF:([\d.]+),/gm),
    (match) => Number(match[1]),
  );
  if (
    !(target >= 1) ||
    durations.length !== starts.length ||
    durations.some(
      (d, i) =>
        Math.round(d) > target ||
        Math.abs(d * 1000 - ((starts[i + 1] ?? durationMs) - starts[i])) > 1,
    )
  )
    throw Error("ABR_TIMING");
}
