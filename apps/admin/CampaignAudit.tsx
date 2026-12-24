import { useState } from "react";
type Audit = {
  campaign: string;
  generatedAt: string | null;
  freshness: "pending" | "fresh" | "stale";
  reconciled: boolean;
  holds: number;
  finalized: number;
  settlements: number;
  matched: number;
  count: number;
  spentMicros: number;
  expectedMicros: number;
  mismatches: number;
};
export function CampaignAudit({
  id,
  load,
}: {
  id: string;
  load: () => Promise<Response>;
}) {
  const [audit, set] = useState<Audit>();
  const [busy, working] = useState(false);
  const [failed, fail] = useState(false);
  async function refresh() {
    working(true);
    fail(false);
    set(undefined);
    try {
      const result: Audit = await (await load()).json();
      if (result.campaign !== id) throw Error();
      set(result);
    } catch {
      fail(true);
    } finally {
      working(false);
    }
  }
  return (
    <section aria-label="Raport rozliczeń">
      <button type="button" disabled={busy} onClick={refresh}>
        Raport rozliczeń
      </button>
      {failed && (
        <p role="alert">Nie można pobrać raportu. Sprawdź dostęp recenzenta.</p>
      )}
      {busy && <p role="status">Pobieranie raportu…</p>}
      {audit &&
        (audit.freshness === "pending" ? (
          <p role="status">Oczekiwanie na pierwszy raport</p>
        ) : (
          <dl className="campaign-audit">
            <dt>Kampania</dt>
            <dd>{id}</dd>
            <dt>Czas raportu UTC</dt>
            <dd>{audit.generatedAt}</dd>
            <dt>Stan przy pobraniu</dt>
            <dd>{audit.freshness === "fresh" ? "Aktualny" : "Nieaktualny"}</dd>
            <dt>Wynik</dt>
            <dd>{audit.reconciled ? "Uzgodniono" : "Nie uzgodniono"}</dd>
            <dt>Rezerwacje</dt>
            <dd>{audit.holds}</dd>
            <dt>Zakończone</dt>
            <dd>{audit.finalized}</dd>
            <dt>Rozliczenia</dt>
            <dd>{audit.settlements}</dd>
            <dt>Zgodne</dt>
            <dd>{audit.matched}</dd>
            <dt>Płatne emisje</dt>
            <dd>{audit.count}</dd>
            <dt>Obciążenie (µPLN)</dt>
            <dd>{audit.spentMicros}</dd>
            <dt>Oczekiwano (µPLN)</dt>
            <dd>{audit.expectedMicros}</dd>
            <dt>Rozbieżności</dt>
            <dd>{audit.mismatches}</dd>
          </dl>
        ))}
    </section>
  );
}
