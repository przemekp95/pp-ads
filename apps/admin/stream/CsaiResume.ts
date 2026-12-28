// Store only the programme clock and consumed opportunities, never a ticket.
export function progress(dash: boolean) {
  const key = dash ? "orbita.dash.1" : "orbita.hls.1";
  const length = dash ? 90 : 12;
  function read() {
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (
        Number.isFinite(value?.position) &&
        value.position >= 0 &&
        value.position < length &&
        typeof value.mid === "boolean" &&
        typeof value.session === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
          value.session,
        )
      )
        return {
          position: Number(value.position),
          session: String(value.session),
          mid: Boolean(value.mid),
        };
    } catch {
      /* Storage may be disabled. */
    }
  }
  const saved = read();
  const session = saved?.session ?? crypto.randomUUID();
  return {
    saved,
    session,
    save(position: number, mid: boolean) {
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({
            position: Math.min(length - 0.1, position),
            mid,
            session,
          }),
        );
      } catch {
        /* Resume is optional. */
      }
    },
    clear() {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* Storage may be disabled. */
      }
    },
  };
}
