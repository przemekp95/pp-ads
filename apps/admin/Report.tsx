import { NumberTicker } from "./NumberTicker.js";
import { Wallet } from "lucide-react";
import { useEffect, useState } from "react";
type Totals = {
  count: number;
  spent: number;
  reserved: number;
  retries: number;
};
export function Report({ budget }: { budget: number }) {
  const [report, set] = useState<Totals>();
  useEffect(() => {
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const r = await fetch("/api/report", { cache: "no-store" });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (active) set(data);
      } catch {
        if (active) set(undefined);
      }
      if (active) timer = window.setTimeout(poll, 650);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  if (!report) return <p className="report">Oczekiwanie na raport z Oracle…</p>;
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
