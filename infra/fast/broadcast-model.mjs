const labels = new Map([
  ["idle", "Gotowy do próby"],
  ["running", "Emisja trwa"],
  ["ended", "Próba zakończona"],
  ["failed", "Błąd emisji"],
]);
export function statusLabel(value) {
  return labels.get(value) ?? "Brak danych";
}
export function streamPath(track) {
  if (!["r1a", "r1b", "r2a", "r2b"].includes(track))
    throw Error("Unknown track");
  return "/playout/" + track + "/index.m3u8";
}
export function resetPreview(previous, current, state) {
  return previous !== current || state === "idle" || state === "failed";
}
