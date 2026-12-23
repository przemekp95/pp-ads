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
  if (!report) return <p>Oczekiwanie na raport z Oracle…</p>;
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
      <div>
        <p>WYDANO</p>
        <b>{money(report.spent)}</b>
      </div>
      <div>
        <p>REZERWACJE</p>
        <b>{money(report.reserved)}</b>
      </div>
      <div>
        <p>DOSTĘPNE</p>
        <b>{money(budget - report.spent - report.reserved)}</b>
      </div>
      <div>
        <p>EMISJE</p>
        <b>{report.count}</b>
      </div>
      <div>
        <p>DUPLIKATY</p>
        <b>{report.retries}</b>
      </div>
    </section>
  );
}
