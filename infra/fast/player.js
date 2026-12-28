const video = document.querySelector("video"),
  statusLine = document.querySelector("output"),
  button = document.querySelector("button");
let viewer;
const post = async (path) => {
  const r = await fetch(path, {
    method: "POST",
    headers: viewer ? { "x-pp-viewer": viewer } : {},
  });
  if (!r.ok) throw Error("Unavailable");
  return r.json();
};
button.onclick = async () => {
  button.disabled = true;
  try {
    const { fill, id } = await post("/join");
    viewer = id;
    statusLine.textContent = fill
      ? window.tvText(
          "Na żywo · zarezerwowano przerwę",
          "Live · break reserved",
        )
      : window.tvText("Na żywo · sam program", "Live · programme only");
    const hls = new Hls({
      xhrSetup: (xhr) => xhr.setRequestHeader("x-pp-viewer", id),
      liveSyncDurationCount: 3,
      maxBufferLength: 8,
    });
    const billed = new Set();
    hls.on(Hls.Events.FRAG_CHANGED, (_, { frag }) => {
      const asset = frag.url.split("/").pop();
      video.dataset.sn = frag.sn;
      video.dataset.asset = asset;
      if (asset.startsWith("film")) {
        const names = ["Orbita I", "Orbita II", "Orbita III"];
        const i = Math.floor(Number(asset.slice(4, -3)) / 15);
        document.querySelector("#guide").textContent =
          window.tvText("Teraz  ", "Now  ") +
          names[i] +
          window.tvText("   /   Następnie  ", "   /   Next  ") +
          names[(i + 1) % 3];
      }
      const cue = new URL(frag.url).searchParams.get("cue");
      if (!cue || billed.has(cue) || !asset.startsWith("spot")) return;
      const frame = async (_, info) => {
        if (info.mediaTime < frag.start)
          return video.requestVideoFrameCallback(frame);
        if (billed.has(cue) || info.mediaTime >= frag.start + frag.duration)
          return;
        billed.add(cue);
        try {
          const r = await post("/confirm?cue=" + cue).catch(() =>
            post("/confirm?cue=" + cue),
          );
          statusLine.textContent =
            r.state === "spent"
              ? window.tvText("Emisja potwierdzona", "Ad confirmed")
              : window.tvText("Brak potwierdzenia", "Unconfirmed");
        } catch {
          statusLine.textContent = window.tvText(
            "Potwierdzenie niedostępne",
            "Confirmation unavailable",
          );
        }
      };
      video.requestVideoFrameCallback(frame);
    });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal)
        statusLine.textContent = window.tvText(
          "Odtwarzanie przerwane",
          "Playback interrupted",
        );
    });
    hls.attachMedia(video);
    hls.loadSource("/live.m3u8");
    await video.play();
  } catch {
    statusLine.textContent = window.tvText(
      "Kanał niedostępny",
      "Channel unavailable",
    );
    button.disabled = false;
  }
};
