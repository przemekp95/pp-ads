import { t, locale } from "./language.js";
import { Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { NumberTicker } from "./NumberTicker.js";

type Totals = {
  count: number;
  spent: number;
  reserved: number;
  retries: number;
};
export function Report({ budget }: { budget: number }) {
  const [revision, restart] = useState(0);
  return (
    <ScopedReport
      key={`${budget}-${revision}`}
      budget={budget}
      retry={() => restart((n) => n + 1)}
    />
  );
}

const delays = [2000, 8000];
type Failure = "denied" | "unavailable" | "invalid" | number;
function message(failure: Failure) {
  switch (failure) {
    case "denied":
      return t(
        "Brak dostępu do raportu.",
        "You don’t have access to this report.",
      );
    case "unavailable":
      return t("Raport niedostępny.", "Report unavailable.");
    case "invalid":
      return t("Nieprawidłowe dane raportu.", "Invalid report data.");
    default: {
      const delay = delays[failure - 1];
      return t(
        `Nie udało się pobrać raportu. Próba ${failure} z 3. ${delay ? `Ponowienie za ${delay / 1000} s.` : "Odświeżanie wstrzymane."}`,
        `Could not load the report. Attempt ${failure} of 3. ${delay ? `Retrying in ${delay / 1000} s.` : "Refresh paused."}`,
      );
    }
  }
}
function ScopedReport({
  budget,
  retry,
}: {
  budget: number;
  retry: () => void;
}) {
  const [snapshot, setSnapshot] = useState<{ totals: Totals; at: Date }>();
  const [error, setError] = useState<Failure>();

  useEffect(() => {
    const lifetime = new AbortController();
    let timer: number;
    let failures = 0;
    async function poll() {
      const request = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), 5000);
      try {
        const response = await fetch("/api/report", {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.any([lifetime.signal, request.signal]),
        });
        if (lifetime.signal.aborted) return;
        if (!response.ok) {
          if (response.status >= 500) throw Error();
          setSnapshot(undefined);
          setError(
            [401, 403].includes(response.status) ? "denied" : "unavailable",
          );
          return;
        }
        const totals: Totals = await response.json();
        if (lifetime.signal.aborted) return;
        if (
          !totals ||
          ![totals.spent, totals.reserved, totals.count, totals.retries].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
          )
        ) {
          setSnapshot(undefined);
          setError("invalid");
          return;
        }
        setSnapshot({ totals, at: new Date() });
        setError(undefined);
        failures = 0;
        timer = window.setTimeout(poll, 1500);
      } catch {
        if (lifetime.signal.aborted) return;
        const delay = delays[failures++];
        setError(failures);
        if (delay) timer = window.setTimeout(poll, delay);
      } finally {
        clearTimeout(timeout);
      }
    }
    void poll();
    return () => {
      lifetime.abort();
      clearTimeout(timer);
    };
  }, []);
  const report = snapshot?.totals;
  const notice = error ? (
    <div>
      <p role="alert">
        {snapshot && t("Dane nieaktualne. ", "Data is out of date. ")}
        {message(error)}
      </p>
      <button type="button" onClick={retry}>
        {t("Ponów", "Retry")}
      </button>
    </div>
  ) : null;
  if (!snapshot || !report)
    return (
      <section className="report">
        {notice ?? (
          <p role="status">{t("Pobieranie raportu…", "Loading report…")}</p>
        )}
      </section>
    );
  const money = (n: number) =>
    `${(n / 1e6).toLocaleString(locale(), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 5,
    })} ${t("zł", "PLN")}`;
  return (
    <section
      className="report"
      data-spent={report.spent}
      data-retries={report.retries}
    >
      <h2>
        <Wallet />
        {t("Wykorzystanie budżetu", "Budget usage")}
      </h2>
      {notice}
      <small>
        {t("Aktualizacja", "Updated")}{" "}
        <time dateTime={snapshot.at.toISOString()}>
          {snapshot.at.toLocaleTimeString(locale())}
        </time>
        {!report.count &&
          !report.reserved &&
          t(" · Brak emisji i rezerwacji", " · No impressions or reservations")}
      </small>
      <div className="amount">
        <b>{money(report.spent)}</b> {t("z", "of")} {money(budget)}
      </div>
      <div aria-hidden="true" className="meter">
        <div style={{ width: `${(report.spent / budget) * 100}%` }} />
        <div style={{ width: `${(report.reserved / budget) * 100}%` }} />
      </div>
      <div className="figures">
        <div>
          {t("Rezerwacje", "Reserved")}{" "}
          <strong>{money(report.reserved)}</strong>
        </div>
        <div>
          {t("Dostępne", "Available")}{" "}
          <strong>{money(budget - report.spent - report.reserved)}</strong>
        </div>
        <div>
          {t("Emisje", "Impressions")}{" "}
          <strong>
            <NumberTicker value={report.count} />
          </strong>
        </div>
        <div>
          {t("Duplikaty", "Duplicates")}{" "}
          <strong>
            <NumberTicker value={report.retries} />
          </strong>
        </div>
      </div>
    </section>
  );
}
