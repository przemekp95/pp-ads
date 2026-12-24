import { channel } from "node:diagnostics_channel";
const epoch = BigInt(Math.round(performance.timeOrigin * 1e6));
export const now = () => epoch + BigInt(Math.round(performance.now() * 1e6));

// Loaded only by the two disposable Node services. Do not retain request objects.
export function instrument(write) {
  const starts = new WeakMap();
  const listeners = [];
  function on(name, callback) {
    const c = channel(name);
    const safe = (event) => {
      try {
        callback(event);
      } catch {
        /* diagnostics must not interrupt a request */
      }
    };
    c.subscribe(safe);
    listeners.push(() => c.unsubscribe(safe));
  }
  function end(request, header) {
    const start = starts.get(request);
    starts.delete(request);
    const match =
      typeof header === "string" &&
      /^00-([a-f0-9]{32})-([a-f0-9]{16})-01$/.exec(header);
    if (start && match)
      write(`PP_TIME ${match[1]} ${match[2]} ${start} ${now()}`);
  }
  on("http.server.request.start", ({ request }) => starts.set(request, now()));
  on("http.server.response.finish", ({ request, response }) =>
    end(request, response.getHeader("traceparent")),
  );
  on("undici:request:create", ({ request }) => starts.set(request, now()));
  on("undici:request:headers", ({ request }) => {
    const h = request.headers;
    for (let i = 0; i < h.length; i += 2)
      if (h[i].toLowerCase() === "traceparent") return end(request, h[i + 1]);
  });
  return () => listeners.forEach((stop) => stop());
}
