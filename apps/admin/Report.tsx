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
function ScopedReport({
  budget,
  retry,
}: {
  budget: number;
  retry: () => void;
}) {
  const [snapshot, setSnapshot] = useState<{ totals: Totals; at: Date }>();
  const [error, setError] = useState("");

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
            [401, 403].includes(response.status)
              ? "Brak dostępu do raportu."
              : "Raport niedostępny.",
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
          setError("Nieprawidłowe dane raportu.");
          return;
        }
        setSnapshot({ totals, at: new Date() });
        setError("");
        failures = 0;
        timer = window.setTimeout(poll, 1500);
      } catch {
        if (lifetime.signal.aborted) return;
        const delay = delays[failures++];
        setError(
          `Nie udało się pobrać raportu. Próba ${failures} z 3. ${delay ? `Ponowienie za ${delay / 1000} s.` : "Odświeżanie wstrzymane."}`,
        );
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
        {snapshot && "Dane nieaktualne. "}
        {error}
      </p>
      <button type="button" onClick={retry}>
        Ponów
      </button>
    </div>
  ) : null;
  if (!snapshot || !report)
    return (
      <section className="report">
        {notice ?? <p role="status">Pobieranie raportu…</p>}
      </section>
    );
  const money = (n: number) =>
    `${(n / 1e6).toLocaleString("pl-PL", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 5,
    })} zł`;
  return (
    <section
      className="report"
      data-spent={report.spent}
      data-retries={report.retries}
    >
      <h2>
        <Wallet />
        Wykorzystanie budżetu
      </h2>
      {notice}
      <small>
        Aktualizacja{" "}
        <time dateTime={snapshot.at.toISOString()}>
          {snapshot.at.toLocaleTimeString("pl-PL")}
        </time>
        {!report.count && !report.reserved && " · Brak emisji i rezerwacji"}
      </small>
      <div className="amount">
        <b>{money(report.spent)}</b> z {money(budget)}
      </div>
      <div aria-hidden="true" className="meter">
        <div style={{ width: `${(report.spent / budget) * 100}%` }} />
        <div style={{ width: `${(report.reserved / budget) * 100}%` }} />
      </div>
      <div className="figures">
        <div>
          Rezerwacje <strong>{money(report.reserved)}</strong>
        </div>
        <div>
          Dostępne{" "}
          <strong>{money(budget - report.spent - report.reserved)}</strong>
        </div>
        <div>
          Emisje{" "}
          <strong>
            <NumberTicker value={report.count} />
          </strong>
        </div>
        <div>
          Duplikaty{" "}
          <strong>
            <NumberTicker value={report.retries} />
          </strong>
        </div>
      </div>
    </section>
  );
}
