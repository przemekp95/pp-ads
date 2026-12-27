import { useState } from "react";
const currency = new Intl.NumberFormat("pl-PL", {
  style: "currency",
  currency: "PLN",
  maximumFractionDigits: 6,
});
export const money = (micros: number) => currency.format(micros / 1e6);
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
  budget,
  load,
  daily,
}: {
  id: string;
  budget: number;
  daily: (day: string) => Promise<Response>;
  load: () => Promise<Response>;
}) {
  const [day, changeDay] = useState(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(
      new Date(),
    ),
  );
  const [file, setFile] = useState<{
    csv: string;
    sha256: string;
    signature: string;
    reconciled: boolean;
  }>();
  async function exportDaily() {
    working(true);
    fail(false);
    setFile(undefined);
    try {
      const data = await (await daily(day)).json();
      if (data.campaign !== id || data.day !== day) throw Error();
      setFile(data);
    } catch {
      fail(true);
    } finally {
      working(false);
    }
  }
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
      <p>Budżet {money(budget)} · Wyniki dla recenzenta</p>
      <button type="button" disabled={busy} onClick={refresh}>
        Raport rozliczeń
      </button>
      <label>
        Dzień rozliczenia (Warszawa)
        <input
          type="date"
          disabled={busy}
          value={day}
          onChange={(e) => {
            changeDay(e.currentTarget.value);
            setFile(undefined);
          }}
        />
      </label>
      <button type="button" disabled={busy || !day} onClick={exportDaily}>
        Przygotuj CSV
      </button>
      {file && (
        <p>
          {file.reconciled ? "Dzień uzgodniony" : "Wymaga sprawdzenia"} ·{" "}
          <a
            download={id + "-" + day + ".csv"}
            href={"data:text/csv;charset=utf-8," + encodeURIComponent(file.csv)}
          >
            Pobierz CSV
          </a>{" "}
          ·{" "}
          <a
            download={id + "-" + day + ".json"}
            href={
              "data:application/json," +
              encodeURIComponent(
                JSON.stringify({
                  sha256: file.sha256,
                  signature: file.signature,
                }),
              )
            }
          >
            Suma i podpis
          </a>
        </p>
      )}
      {failed && (
        <p role="alert">Nie można pobrać raportu. Sprawdź dostęp recenzenta.</p>
      )}
      {busy && <p role="status">Pobieranie raportu…</p>}
      {audit &&
        (audit.freshness === "pending" ? (
          <p role="status">Oczekiwanie na pierwszy raport</p>
        ) : (
          <>
            {" "}
            <p role="status">
              {audit.freshness === "stale" ? "Nieaktualne dane · " : ""}Płatne
              emisje · {audit.count} <br />
              Wydano{" "}
              <strong>
                {money(audit.spentMicros)} z {money(budget)}
              </strong>
            </p>
            <dl className="campaign-audit">
              <dt>Kampania</dt>
              <dd>{id}</dd>
              <dt>Czas raportu UTC</dt>
              <dd>{audit.generatedAt}</dd>
              <dt>Stan przy pobraniu</dt>
              <dd>
                {audit.freshness === "fresh" ? "Aktualny" : "Nieaktualny"}
              </dd>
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
          </>
        ))}
    </section>
  );
}
