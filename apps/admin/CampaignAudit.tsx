import { t, locale } from "./language.js";
import { useState } from "react";
const currency = (language: string) =>
  new Intl.NumberFormat(language, {
    style: "currency",
    currency: "PLN",
    maximumFractionDigits: 6,
  });
const currencies = { "pl-PL": currency("pl-PL"), "en-US": currency("en-US") };
export const money = (micros: number) =>
  currencies[locale()].format(micros / 1e6);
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
    <section aria-label={t("Raport rozliczeń", "Settlement report")}>
      <p>
        {t("Budżet", "Budget")} {money(budget)}{" "}
        {t("· Wyniki dla recenzenta", "· Reviewer results")}
      </p>
      <button type="button" disabled={busy} onClick={refresh}>
        {t("Raport rozliczeń", "Settlement report")}
      </button>
      <label>
        {t("Dzień rozliczenia (Warszawa)", "Settlement date (Warsaw)")}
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
        {t("Przygotuj CSV", "Prepare CSV")}
      </button>
      {file && (
        <p>
          {file.reconciled
            ? t("Dzień uzgodniony", "Day reconciled")
            : t("Wymaga sprawdzenia", "Needs review")}{" "}
          ·{" "}
          <a
            download={id + "-" + day + ".csv"}
            href={"data:text/csv;charset=utf-8," + encodeURIComponent(file.csv)}
          >
            {t("Pobierz CSV", "Download CSV")}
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
            {t("Suma i podpis", "Checksum and signature")}
          </a>
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            "Nie można pobrać raportu. Sprawdź dostęp recenzenta.",
            "Unable to load the report. Check your reviewer access.",
          )}
        </p>
      )}
      {busy && (
        <p role="status">{t("Pobieranie raportu…", "Loading report…")}</p>
      )}
      {audit &&
        (audit.freshness === "pending" ? (
          <p role="status">
            {t(
              "Oczekiwanie na pierwszy raport",
              "Waiting for the first report",
            )}
          </p>
        ) : (
          <>
            {" "}
            <p role="status">
              {audit.freshness === "stale"
                ? t("Nieaktualne dane · ", "Outdated data · ")
                : ""}
              {t("Płatne emisje ·", "Paid impressions ·")} {audit.count} <br />
              {t("Wydano", "Spent")}{" "}
              <strong>
                {money(audit.spentMicros)} {t("z", "of")} {money(budget)}
              </strong>
            </p>
            <dl className="campaign-audit">
              <dt>{t("Kampania", "Campaign")}</dt>
              <dd>{id}</dd>
              <dt>{t("Czas raportu UTC", "Report time (UTC)")}</dt>
              <dd>{audit.generatedAt}</dd>
              <dt>{t("Stan przy pobraniu", "Status when retrieved")}</dt>
              <dd>
                {audit.freshness === "fresh"
                  ? t("Aktualny", "Current")
                  : t("Nieaktualny", "Outdated")}
              </dd>
              <dt>{t("Wynik", "Result")}</dt>
              <dd>
                {audit.reconciled
                  ? t("Uzgodniono", "Reconciled")
                  : t("Nie uzgodniono", "Unreconciled")}
              </dd>
              <dt>{t("Rezerwacje", "Reservations")}</dt>
              <dd>{audit.holds}</dd>
              <dt>{t("Zakończone", "Finalized")}</dt>
              <dd>{audit.finalized}</dd>
              <dt>{t("Rozliczenia", "Settlements")}</dt>
              <dd>{audit.settlements}</dd>
              <dt>{t("Zgodne", "Matched")}</dt>
              <dd>{audit.matched}</dd>
              <dt>{t("Płatne emisje", "Paid impressions")}</dt>
              <dd>{audit.count}</dd>
              <dt>{t("Obciążenie (µPLN)", "Charged (µPLN)")}</dt>
              <dd>{audit.spentMicros}</dd>
              <dt>{t("Oczekiwano (µPLN)", "Expected (µPLN)")}</dt>
              <dd>{audit.expectedMicros}</dd>
              <dt>{t("Rozbieżności", "Discrepancies")}</dt>
              <dd>{audit.mismatches}</dd>
            </dl>
          </>
        ))}
    </section>
  );
}
