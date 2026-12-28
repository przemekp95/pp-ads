const video = document.querySelector("video");
const label = document.querySelector("output");
const origins = await (await fetch("/origins")).json();
let player;
async function watch(mode) {
  player?.destroy();
  video.replaceChildren();
  video.removeAttribute("src");
  video.load();
  const started = performance.now();
  const result = {
    mode,
    sessions: [],
    frames: 0,
    switches: [],
    hashes: [],
    captions: "",
    stallMs: 0,
  };
  window.result = result;
  let current = document.querySelector("select").selectedIndex;
  const controls = document.querySelectorAll("button,select");
  for (const button of controls) button.disabled = true;
  function finish(error) {
    if (result.done) return;
    result.error = error?.message;
    result.done = true;
    if (error)
      label.textContent = window.tvText("Błąd • ", "Error • ") + error.message;
    for (const button of controls) button.disabled = false;
  }
  async function session() {
    const host = origins[current];
    const region = "r" + (current + 1);
    const response = await fetch(host + "/archive/" + region + "/" + mode);
    if (response.status === 403 && !result.sessions.length) {
      result.denied = true;
      label.textContent = window.tvText("Odmowa • ", "Access denied • ") + mode;
      finish();
      return;
    }
    if (!response.ok)
      throw Error(window.tvText("Sesja ", "Session ") + response.status);
    const item = await response.json();
    const first = result.sessions[0];
    if (
      first &&
      (first.programId !== item.programId ||
        first.startMs !== item.startMs ||
        JSON.stringify(first.segmentStartMs) !==
          JSON.stringify(item.segmentStartMs))
    )
      throw Error(window.tvText("Niezgodność UTC", "UTC mismatch"));
    result.sessions.push(item);
    label.textContent =
      region + " • " + mode + " • " + new Date(item.startMs).toISOString();
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.srclang = "pl";
    track.default = true;
    track.src = host + item.captions;
    video.replaceChildren(track);
    track.track.mode = "showing";
    return host + item.playlist;
  }
  try {
    const source = await session();
    if (!source) return;
    let urls;
    class Regional extends window.Hls.DefaultConfig.loader {
      load(context, config, handlers) {
        const n = Number(
          new URL(context.url).pathname.match(/\/(\d+)\.ts$/)[1],
        );
        this.stats.loading.start = performance.now();
        const fetchSegment = async () => {
          let url = urls?.[n] ?? context.url;
          let response = await fetch(url).catch(() => null);
          if (!response || response.status === 503) {
            const detected = performance.now();
            current = 1 - current;
            const index = await session();
            const manifest = await fetch(index);
            if (!manifest.ok)
              throw Error(
                window.tvText("Brak manifestu", "Manifest unavailable"),
              );
            urls = (await manifest.text())
              .split(/\r?\n/)
              .filter((s) => s.endsWith(".ts"))
              .map((s) => new URL(s, index).href);
            if (urls.length !== 3 || !urls[n].endsWith("/" + n + ".ts"))
              throw Error(
                window.tvText("Brak segmentu", "Segment unavailable"),
              );
            url = urls[n];
            response = await fetch(url);
            result.switches.push({
              detected,
              position: n * 2,
              region: current + 1,
            });
          }
          if (!response.ok) throw Error("Segment " + response.status);
          this.stats.loading.first = performance.now();
          const data = await response.arrayBuffer();
          this.stats.loading.end = performance.now();
          this.stats.loaded = this.stats.total = data.byteLength;
          const bytes = new Uint8Array(
            await crypto.subtle.digest("SHA-256", data),
          );
          result.hashes[n] = Array.from(bytes, (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
          handlers.onSuccess(
            { url, data, code: 200 },
            this.stats,
            context,
            response,
          );
        };
        fetchSegment().catch(finish);
      }
    }
    let stalled;
    video.onwaiting = () => {
      if (result.frames) stalled ??= performance.now();
    };
    video.onplaying = () => {
      if (stalled) result.stallMs += performance.now() - stalled;
      stalled = undefined;
    };
    video.onended = () => finish();
    const frame = (_, meta) => {
      if (result.done) return;
      const now = performance.now();
      result.frames++;
      result.startupMs ??= now - started;
      result.lastTime = meta.mediaTime;
      const caption = video.querySelector("track")?.track.activeCues?.[0];
      if (caption) result.captions = caption.text;
      for (const change of result.switches)
        if (meta.mediaTime >= change.position) {
          change.firstWallMs ??= Date.now();
          change.firstFrameMs ??= now - change.detected;
        }
      video.requestVideoFrameCallback(frame);
    };
    player = new window.Hls({
      fLoader: Regional,
      maxBufferLength: 0.65,
      maxMaxBufferLength: 0.65,
    });
    player.on(window.Hls.Events.ERROR, (_, data) => {
      if (data.fatal) finish(Error(data.details));
    });
    player.loadSource(source);
    player.attachMedia(video);
    video.requestVideoFrameCallback(frame);
    await video.play();
  } catch (error) {
    finish(error);
  }
}
for (const button of document.querySelectorAll("button"))
  button.onclick = () => watch(button.id);
