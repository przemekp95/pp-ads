const labels = new Map([
  ["idle", ["Gotowy do próby", "Ready for rehearsal"]],
  ["running", ["Emisja trwa", "On air"]],
  ["ended", ["Próba zakończona", "Rehearsal finished"]],
  ["failed", ["Błąd emisji", "Broadcast error"]],
]);
export function statusLabel(value, lang = "pl") {
  return (labels.get(value) ?? ["Brak danych", "No data"])[
    lang === "en" ? 1 : 0
  ];
}
export function streamPath(track) {
  if (!["r1a", "r1b", "r2a", "r2b"].includes(track))
    throw Error("Unknown track");
  return "/playout/" + track + "/index.m3u8";
}
export function resetPreview(previous, current, state) {
  return previous !== current || state === "idle" || state === "failed";
}
