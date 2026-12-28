export function locale(): "en-US" | "pl-PL" {
  return typeof document !== "undefined" &&
    document.documentElement.lang === "en"
    ? "en-US"
    : "pl-PL";
}
export function t(pl: string, en: string) {
  return locale() === "en-US" ? en : pl;
}
