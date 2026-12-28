const el = (selector) => document.querySelector(selector);
const make = (tag, text = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
let revision = null,
  slots = [],
  page = 0;
const statusLine = el("[role=status]");
function add({ asset = "orbita1", seconds = 30 } = {}) {
  const row = make("div"),
    select = make("select"),
    duration = make("input"),
    remove = make("button", window.tvText("Usuń", "Remove"));
  for (const [id, title] of Object.entries({
    orbita1: "Orbita I",
    studio: "Studio • live",
    orbita3: "Orbita III",
  }))
    select.add(new Option(title, id));
  select.value = asset;
  select.setAttribute("aria-label", window.tvText("Audycja", "Programme"));
  duration.type = "number";
  duration.min = 10;
  duration.max = 3600;
  duration.step = 2;
  duration.value = seconds;
  duration.setAttribute(
    "aria-label",
    window.tvText("Czas w sekundach", "Duration in seconds"),
  );
  duration.disabled = asset !== "studio";
  select.onchange = () => {
    duration.disabled = select.value !== "studio";
    duration.value = 30;
  };
  remove.onclick = () => row.remove();
  row.append(select, duration, " s ", remove);
  el("#items").append(row);
}
function draw() {
  const body = el("tbody");
  body.replaceChildren();
  el("#prev").disabled = page === 0;
  el("#next").disabled = (page + 1) * 20 >= slots.length;
  for (const s of slots.slice(page * 20, page * 20 + 20)) {
    const row = make("tr"),
      action = make("td");
    for (const value of [
      s.startUtc.slice(0, 19).replace("T", " "),
      s.local,
      s.asset === "short"
        ? window.tvText(s.title, "Signal")
        : s.asset === "expired"
          ? window.tvText(s.title, "Archive")
          : s.title,
      (s.endMs - s.startMs) / 1000 + " s",
    ])
      row.append(make("td", value));
    if (s.kind === "live" && s.endMs > Date.now()) {
      const extend = make("button", "+10 s");
      extend.onclick = () => save({ id: s.id, seconds: 10 });
      action.append(extend);
    }
    row.append(action);
    body.append(row);
  }
}
async function load() {
  const state = await (await fetch("/schedule/state")).json();
  const plan = state.revision
    ? await (await fetch("/schedule/plan")).json()
    : null;
  if (state.revision !== (plan?.revision ?? null))
    throw Error(window.tvText("Odśwież stronę", "Refresh the page"));
  revision = state.revision;
  slots = plan?.slots ?? [];
  const draft = state.draft ?? {
    startMs: Date.now() + 60000,
    items: ["orbita1", "studio", "orbita3"].map((asset) => ({
      asset,
      seconds: 30,
    })),
  };
  el("#start").value = new Date(draft.startMs).toISOString().slice(0, 19);
  el("#items").replaceChildren();
  draft.items.forEach(add);
  page = Math.min(page, Math.max(0, Math.ceil(slots.length / 20) - 1));
  draw();
  statusLine.textContent = revision
    ? window.tvText("Zatwierdzono • ", "Approved • ") +
      state.count +
      " • " +
      revision.slice(0, 12)
    : window.tvText("Brak publikacji", "No schedule published");
  el("#publish").disabled = false;
}
async function save(input) {
  if (!el("#reason").value.trim()) {
    statusLine.textContent = window.tvText("Podaj powód.", "Enter a reason.");
    el("#reason").focus();
    return;
  }
  try {
    const result = await fetch("/schedule/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ revision, ...input, reason: el("#reason").value }),
    });
    if (!result.ok) {
      const code = (await result.json()).error;
      const message = new Map([
        ["on-air", "Changes are locked during playout."],
        ["revision", "Schedule changed. Reload before editing."],
        ["rights", "Rights do not cover the schedule."],
        ["UTC", "Check the UTC start time."],
        [
          "duration",
          "Check programme duration and use whole two-second steps.",
        ],
        ["pilot-duration", "Each programme must last at least 10 seconds."],
        ["extension", "Cannot extend this programme."],
        ["live", "Select a live programme that has not ended."],
        ["reason", "Enter a reason."],
        ["items", "Include 1 to 120 programmes."],
        ["cycle", "The cycle cannot exceed 24 hours."],
      ]).get(code);
      statusLine.textContent = window.tvText(
        "Odrzucono zmianę • " + code,
        message ?? "Schedule change rejected.",
      );
      return;
    }
    el("#reason").value = "";
    await load();
  } catch (e) {
    statusLine.textContent = window.tvText(
      e.message,
      "Unable to confirm the change. Reload the schedule.",
    );
  }
}
el("#publish").onclick = () =>
  save({
    draft: {
      startMs: Date.parse(el("#start").value + "Z"),
      items: [...el("#items").children].map((row) => ({
        asset: row.children[0].value,
        seconds: row.children[1].valueAsNumber,
      })),
    },
  });
el("#add").onclick = () => add();
el("#prev").onclick = () => {
  page--;
  draw();
};
el("#next").onclick = () => {
  page++;
  draw();
};
load().catch(() => {
  statusLine.textContent = window.tvText(
    "Nie można odczytać planu. Odśwież stronę.",
    "Cannot load schedule. Refresh the page.",
  );
});
