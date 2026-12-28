export { t, locale } from "./stream/index.js";
export function languageFor(
  search: string,
  stored: string | null,
): "en" | "pl" {
  const requested = new URLSearchParams(search).get("lang");
  if (requested === "pl" || requested === "en") return requested;
  return stored === "en" ? "en" : "pl";
}

export function localLink(path: string, lang: "pl" | "en") {
  if (path.startsWith("#")) return path;
  const target = new URL(path);
  target.searchParams.set("lang", lang);
  return target.href;
}
