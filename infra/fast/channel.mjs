const shows = ["Orbita I", "Orbita II", "Orbita III"];
export function guide(index) {
  const i = Math.floor(index / 15) % 3;
  return { now: shows[i], next: shows[(i + 1) % 3] };
}
export function splice(list, enabled, slot = 10, after = -1, cue) {
  if (!enabled) return list;
  let sn = Number(list.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)?.[1] ?? 0);
  return list.replace(
    /(#EXTINF:[^\n]+\n)([^\n]*\/)film(\d+)\.ts/g,
    (original, info, path, index) => {
      if (sn++ <= after || (cue !== undefined && sn - 1 > cue + 5))
        return original;
      const part = Number(index) - slot;
      if (part < 0 || part > 5) return original;
      if (part === 5) return "#EXT-X-DISCONTINUITY\n" + original;
      return (
        (part === 0 ? "#EXT-X-DISCONTINUITY\n" : "") +
        info +
        path +
        "spot" +
        part +
        ".ts" +
        (cue === undefined ? "" : "?cue=" + cue)
      );
    },
  );
}
export async function refresh(v, list, reserve) {
  const films = [...list.matchAll(/film(\d+)\.ts/g)];
  const edge = Number(films.at(-1)[1]);
  const sn =
    Number(list.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)[1]) + films.length - 1;
  v.end = Date.now() + 65000;
  if (!v.current || sn >= v.current.start + 5) {
    const distance = (10 - (edge % 15) + 15) % 15;
    const delta = distance < 2 ? distance + 15 : distance;
    const start = sn + delta;
    const b = {
      id: v.id,
      slot: (edge + delta) % 45,
      start,
      end: Date.now() + 55000,
    };
    v.breaks.set(start, b);
    v.current = b;
    b.ready = reserve(b);
  }
  await v.current.ready;
  return v.current;
}

// Retain the cue until it leaves the sliding window, independently of billing.
export function windowFor(v, list) {
  const first = Number(list.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)[1]);
  let offset = v.offset ?? 0;
  for (const item of [...v.breaks.values()].reverse()) {
    const past = first > item.start + 5;
    if (item.fill) {
      // Eyevinn already inserts a discontinuity at the 45-segment loop.
      const gone =
        Number(first > item.start) + Number(item.slot !== 40 && past);
      offset += gone;
      if (past && item.expired) v.offset = (v.offset ?? 0) + gone;
      if (!past)
        list = splice(list, true, item.slot, item.start - 1, item.start);
    }
    if (past && item.expired) v.breaks.delete(item.start);
  }
  return list.replace(
    /#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/,
    (_, n) => "#EXT-X-DISCONTINUITY-SEQUENCE:" + (Number(n) + offset),
  );
}
