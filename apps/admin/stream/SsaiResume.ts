const key = "orbita.ssai.1";
type Checkpoint = {
  session: string;
  nonce: string | null;
  time: number;
  programme: number;
  floor: number;
};
const uuid = /^[a-f0-9-]{36}$/;
export function checkpoint(): Checkpoint | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return;
    sessionStorage.removeItem(key);
    if (
      (
        performance.getEntriesByType(
          "navigation",
        )[0] as PerformanceNavigationTiming
      )?.type !== "reload"
    )
      return;
    const value = JSON.parse(raw);
    if (
      typeof value.session === "string" &&
      uuid.test(value.session) &&
      (value.nonce === null ||
        (typeof value.nonce === "string" && uuid.test(value.nonce))) &&
      [value.time, value.floor, value.programme].every(
        (n) => Number.isFinite(n) && n >= 0 && n <= 42,
      ) &&
      value.programme <= 12
    )
      return value;
  } catch {
    /* No signed material is ever saved. */
  }
  return { session: "", nonce: null, time: 0, programme: 0, floor: 0 };
}

export function saveOnHide(read: () => Checkpoint) {
  const hide = (event: PageTransitionEvent) => {
    if (event.persisted) return;
    try {
      const { session, nonce, time, programme, floor } = read();
      sessionStorage.setItem(
        key,
        JSON.stringify({
          session:
            typeof session === "string" && uuid.test(session) ? session : "",
          nonce: typeof nonce === "string" && uuid.test(nonce) ? nonce : null,
          time,
          programme,
          floor,
        }),
      );
    } catch {
      /* Storage disabled. */
    }
  };
  window.addEventListener("pagehide", hide);
  return () => window.removeEventListener("pagehide", hide);
}
