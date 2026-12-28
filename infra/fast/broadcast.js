import { statusLabel, streamPath, resetPreview } from "./broadcast-model.mjs";
const byId = (id) => document.getElementById(id);
const start = byId("start"),
  track = byId("track"),
  video = document.querySelector("video");
let previousRun,
  player,
  activeTrack,
  submitting = false;
function detach() {
  player?.destroy();
  player = undefined;
  activeTrack = undefined;
  video.removeAttribute("src");
  video.load();
}
function preview(events) {
  const selected = track.value;
  if (!events.some((e) => e.track === selected)) return;
  if (activeTrack === selected) return;
  detach();
  activeTrack = selected;
  const path = streamPath(selected);
  if (window.Hls?.isSupported()) {
    player = new window.Hls({ liveSyncDurationCount: 3 });
    player.on(window.Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      byId("hint").textContent = window.tvText(
        "Utrata podglądu. Ponawiam połączenie.",
        "Preview lost. Reconnecting.",
      );
      detach();
    });
    player.loadSource(path);
    player.attachMedia(video);
  } else if (video.canPlayType("application/vnd.apple.mpegurl"))
    video.src = path;
  else {
    byId("hint").textContent = window.tvText(
      "Przeglądarka nie obsługuje HLS.",
      "This browser does not support HLS.",
    );
    return;
  }
  video.play().catch(() => {
    if (activeTrack === selected)
      byId("hint").textContent = window.tvText(
        "Uruchom odtwarzanie w podglądzie.",
        "Press play in the preview.",
      );
  });
}
video.onplaying = () => {
  byId("hint").textContent = "";
};
track.onchange = detach;
function render(events) {
  const cards = events.slice(-4).map((e) => {
    const card = document.createElement("article");
    const name = document.createElement("strong");
    name.textContent = String(e.track).toUpperCase();
    const detail = document.createElement("p");
    detail.textContent = [e.id, e.kind, e.source].filter(Boolean).join(" · ");
    const time = document.createElement("time");
    time.textContent = Number.isFinite(e.issuedMs)
      ? new Date(e.issuedMs).toISOString()
      : "—";
    card.append(name, detail, time);
    return card;
  });
  byId("outputs").replaceChildren(...cards);
}
async function refresh() {
  try {
    const response = await fetch("/playout/status", {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw Error();
    const { state, events, runId } = await response.json();
    byId("state").textContent = statusLabel(
      state,
      document.documentElement.lang,
    );
    start.disabled = submitting || !["idle", "ended", "failed"].includes(state);
    render(events);
    if (activeTrack && resetPreview(previousRun, runId, state)) detach();
    previousRun = runId;
    if (state === "running") preview(events);
  } catch {
    byId("state").textContent = statusLabel(
      null,
      document.documentElement.lang,
    );
    start.disabled = true;
    render([]);
  }
  window.setTimeout(refresh, 2000);
}
start.onclick = async () => {
  if (submitting) return;
  submitting = start.disabled = true;
  byId("notice").textContent = "";
  try {
    const r = await fetch("/playout/start", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
    });
    if (r.status !== 202) throw Error();
  } catch {
    byId("notice").textContent = window.tvText(
      "Brak potwierdzenia startu. Sprawdź stan emisji i zatwierdzenie planu.",
      "Start not confirmed. Check the broadcast status and schedule approval.",
    );
  } finally {
    submitting = false;
  }
};
refresh();
