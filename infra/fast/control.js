const byId = (id) => document.getElementById(id);
const source = (id) =>
  id === "slate"
    ? window.tvText("Plansza zastępcza", "Fallback slate")
    : window.tvText("Wejście ", "Input ") + id;
const description = {
  silence: window.tvText("Cisza", "Silence"),
  freeze: window.tvText("Zamrożenie obrazu", "Frozen video"),
  drift: window.tvText("Dryf A/V", "A/V drift"),
  missing: window.tvText("Brak sygnału", "No signal"),
  stale: window.tvText("Brak aktualizacji", "No updates"),
  encoder: window.tvText("Błąd kodowania", "Encoding error"),
  failed: window.tvText("Przerwana emisja", "Broadcast interrupted"),
};
const alarm = (code) => {
  const [id, kind] = code.split(":");
  return (
    (id === "encoder"
      ? window.tvText("Emisja", "Broadcast")
      : id.toUpperCase()) +
    " · " +
    description[kind]
  );
};
const events = {
  alarm: "Alarm",
  clear: window.tvText("Ustąpienie", "Cleared"),
  operator: "Operator",
  automatic: window.tvText("Automat", "Automatic"),
  begin: window.tvText("Rozpoczęto próbę", "Rehearsal started"),
  ended: window.tvText("Koniec próby", "Rehearsal ended"),
  failed: window.tvText("Błąd emisji", "Broadcast error"),
};
let version,
  busy = false,
  reading;
const monitors = ["A", "B"].map((id) => {
  const section = byId("monitor").content.firstElementChild.cloneNode(true);
  const video = section.querySelector("video");
  video.setAttribute("aria-label", window.tvText("Podgląd ", "Preview ") + id);
  section.querySelector("h2").textContent = source(id);
  const button = section.querySelector("button");
  button.id = id;
  button.textContent = window.tvText("Wybierz ", "Select ") + id;
  byId("inputs").append(section);
  return { id, section, button, video };
});
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function display(state) {
  const { source: active, status, inputs, history, alarms, manifests } = state;
  const ready = status === "running" && state.updated !== null;
  const blocked = alarms.some(
    (code) => !code.startsWith("A:") && !code.startsWith("B:"),
  );
  byId("status").textContent = ready
    ? window.tvText("Wybrano · ", "Selected · ") + source(active)
    : status === "failed"
      ? window.tvText("Emisja przerwana", "Broadcast interrupted")
      : status === "ended"
        ? window.tvText("Próba zakończona", "Rehearsal finished")
        : window.tvText("Oczekiwanie na emisję", "Waiting for broadcast");
  byId("alert").textContent = alarms.length
    ? alarms.map(alarm).join(" / ")
    : ready && active === "slate"
      ? window.tvText(
          "Po kontroli podglądu wybierz wejście, aby wrócić do programu.",
          "Check the preview, then select an input to return to the programme.",
        )
      : "";
  for (const { id, section, button, video } of monitors) {
    const data = inputs[id];
    const issues = data?.alarms ?? [];
    section.dataset.alarm = String(issues.length > 0);
    const fields = issues.length
      ? issues.map((key) => description[key])
      : [window.tvText("Dźwięk i obraz prawidłowe", "Audio and video OK")];
    if (data?.driftMs != null)
      fields.push(
        window.tvText("Dryf A/V ", "A/V drift ") + data.driftMs + " ms",
      );
    section.querySelector(".health").textContent =
      ready && !alarms.includes("encoder:stale")
        ? fields.join(" · ")
        : window.tvText("Brak bieżącej próbki", "No current sample");
    button.disabled = !ready || blocked || !!issues.length || active === id;
    button.setAttribute("aria-pressed", String(ready && active === id));
    button.textContent =
      ready && active === id
        ? window.tvText("Wybrano ", "Selected ") + id
        : ready && active === "slate"
          ? window.tvText("Potwierdź powrót na ", "Confirm return to ") + id
          : window.tvText("Wybierz ", "Select ") + id;
    if (
      !ready ||
      issues.includes("missing") ||
      issues.includes("stale") ||
      alarms.includes("encoder:stale")
    ) {
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    } else if (!video.hasAttribute("src") || video.ended || video.error) {
      video.src = "/control/" + id + ".webm";
      video.play().catch(() => {});
    }
  }
  byId("slate").disabled = !ready || active === "slate";
  byId("slate").setAttribute(
    "aria-pressed",
    String(ready && active === "slate"),
  );
  byId("tracks").replaceChildren(
    ...["r1a", "r1b", "r2a", "r2b"].map((id) => {
      const row = document.createElement("div");
      const age = manifests[id];
      row.append(
        element("dt", window.tvText("Tor ", "Output ") + id.toUpperCase()),
        element(
          "dd",
          !ready || age == null
            ? "—"
            : (age / 1000).toFixed(1).replace(".", window.tvText(",", ".")) +
                " s",
        ),
      );
      return row;
    }),
  );
  if (version !== state.version) {
    byId("history").replaceChildren(
      ...history.map((h) => {
        const item = document.createElement("li");
        item.append(
          element("time", h.at.slice(11, 23) + " UTC"),
          element(
            "span",
            [
              events[h.event],
              h.code ? alarm(h.code) : h.source ? source(h.source) : "",
            ].join(" "),
          ),
        );
        return item;
      }),
    );
    version = state.version;
  }
}
async function refresh(id) {
  if (busy && !id) return;
  if (id && reading) reading.abort();
  else if (busy) return;
  const token = new AbortController();
  reading = id ? null : token;
  busy = true;
  if (id)
    for (const button of document.querySelectorAll("button"))
      button.disabled = true;
  try {
    const response = await fetch(id ? "/control/" + id : "/control.json", {
      ...(id ? { method: "POST", headers: { "if-match": version } } : {}),
      signal: AbortSignal.any([token.signal, AbortSignal.timeout(2200)]),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw Error();
    const state = await response.json();
    if (!token.signal.aborted) display(state);
  } catch {
    if (token.signal.aborted) return;
    byId("status").textContent = id
      ? window.tvText(
          "Nie potwierdzono zmiany. Sprawdź dziennik.",
          "Change not confirmed. Check the operator log.",
        )
      : window.tvText("Brak łączności z reżyserką", "Control room unavailable");
    document.querySelectorAll("button").forEach((button) => {
      button.disabled = true;
    });
  } finally {
    if (!token.signal.aborted) {
      busy = false;
      reading = null;
    }
  }
}
for (const button of document.querySelectorAll("button"))
  button.onclick = () => refresh(button.id);
refresh();
setInterval(() => refresh(), 650);
