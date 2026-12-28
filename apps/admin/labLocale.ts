export type Language = "pl" | "en";
export const receipts = {
  "GAM Single Inline Linear": ["GAM Single Inline Linear", "frame"],
  "IMA błąd 303": ["IMA error 303", "error"],
  "IMA start": ["IMA start", "frame"],
  "IMA emisja": ["IMA impression", "frame"],
  "IMA 25%": ["IMA 25%", "frame"],
  "IMA 50%": ["IMA 50%", "frame"],
  "IMA 75%": ["IMA 75%", "frame"],
  "IMA koniec": ["IMA complete", "frame"],
  "Pierwsza klatka": ["First frame", "frame"],
  Rezerwacja: ["Reservation", "reservation"],
  "Playlista HLS": ["HLS playlist", "playlist"],
  "Reklama niedostępna": ["Ad unavailable", "error"],
  "Brak reklamy": ["No ad", "empty"],
  "Zwolniono rezerwację": ["Reservation released", "reservation"],
  "Duplikat · bez dopłaty": ["Duplicate · no extra charge", "duplicate"],
  Zaksięgowano: ["Charge posted", "charge"],
  "Sprawdź stan w raporcie": ["Check the report", "error"],
  "Bez opłaty": ["No charge", "empty"],
  "Zakończenie do weryfikacji": ["Completion under review", "error"],
  "Do uzgodnienia": ["Pending reconciliation", "error"],
  "Brak potwierdzenia": ["No confirmation", "error"],
};
export type Total = {
  count: number;
  spentMicros: number;
  reconciled: boolean;
  kind: string;
};
export function balance(data: Total | undefined, lang: Language) {
  const en = lang === "en";
  if (!data)
    return en ? "No spending confirmation" : "Brak potwierdzenia wydatku";
  const { count, spentMicros, kind, reconciled } = data;
  const plural = new Intl.PluralRules(lang).select(count);
  const noun = en
    ? plural === "one"
      ? "impression"
      : "impressions"
    : plural === "one"
      ? "emisja"
      : plural === "few"
        ? "emisje"
        : "emisji";
  const amount = (spentMicros / 1e6).toLocaleString(lang, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
  return [
    kind,
    en ? "campaign total" : "suma kampanii",
    `${count} ${noun}`,
    amount + (en ? " PLN" : " zł"),
    en
      ? reconciled
        ? "reconciled"
        : "pending reconciliation"
      : reconciled
        ? "uzgodniono"
        : "do uzgodnienia",
  ].join(" · ");
}

// Restrict previews to our synthetic template, even if a future API sends raw URLs.
export function previewXml(value: unknown) {
  if (typeof value !== "string" || value.includes("<!")) return;
  const doc = new DOMParser().parseFromString(value, "application/xml");
  if (doc.documentElement.tagName !== "VAST") return;
  for (const el of doc.querySelectorAll("*")) {
    if (
      !/^(VAST|Ad|InLine|AdSystem|AdTitle|Impression|AdServingId|Creatives|Creative|UniversalAdId|Linear|Duration|MediaFiles|MediaFile)$/.test(
        el.tagName,
      )
    )
      return;
    for (const attr of el.attributes) {
      if (
        !/^(version|id|idRegistry|delivery|type|width|height)$/.test(
          attr.name,
        ) ||
        !/^(\d+(\.\d+)?|unknown|progressive|video\/webm)$/.test(attr.value)
      )
        return;
    }
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) continue;
      if (child.nodeType !== Node.TEXT_NODE) return;
      if (
        !/^(PP Ads|PP Solutions|unknown|\d\d:\d\d:\d\d|\[redacted\])?$/.test(
          child.textContent?.trim() ?? "",
        )
      )
        child.textContent = "[redacted]";
    }
  }
  return new XMLSerializer().serializeToString(doc.documentElement);
}
export function previewHls(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) =>
      /^(#EXTM3U|#EXTINF:\d+(?:\.\d+)?,|#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|DISCONTINUITY|ENDLIST)|\[segment-\d+\.ts\])?$/.test(
        line,
      )
        ? line
        : "[redacted]",
    )
    .join("\n");
}
