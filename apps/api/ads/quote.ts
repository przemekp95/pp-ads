export function quote(
  settings: { budget: number; cpm: number; cap: number },
  used: number,
  hits: number,
) {
  if (hits >= settings.cap) return { reason: "Limit sesji" };
  // 1 grosz = 10 000 micro-PLN, CPM covers 1000 impressions.
  const cost = settings.cpm * 10;
  if (used + cost > settings.budget) return { reason: "Brak budżetu" };
  return { cost };
}
