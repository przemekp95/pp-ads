import { Report } from "./Report.js";
import { Player } from "./Player.js";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState } from "react";
import "./style.css";
type Settings = { budget: number; cpm: number; cap: number };
export async function api(path: string, data?: unknown) {
  const r = await fetch(
    `/api/${path}`,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  if (!r.ok)
    throw Error(
      "Nie udało się wykonać operacji. Sprawdź ustawienia i połączenie.",
    );
  return r.json();
}
function App() {
  const [settings, set] = useState<Settings>();
  const [message, msg] = useState("");
  const [confirm, ask] = useState(false);
  const [revision, bump] = useState(0);
  const load = useCallback(async (path: string, data?: unknown, label = "") => {
    try {
      set(await api(path, data));
      bump((n) => n + 1);
      msg(label);
      ask(false);
    } catch (e) {
      msg(String(e));
    }
  }, []);
  useEffect(() => {
    void load("campaign");
  }, [load]);
  return (
    <>
      <header>
        <strong>
          <i>▶</i> PP Ads
        </strong>
        <span>Studio kampanii</span>
        <small>LOKALNIE · ORACLE</small>
      </header>
      <main>
        <div className="top">
          <div>
            <p>PP SOLUTIONS / KAMPANIA 01</p>
            <h1>Orbita</h1>
          </div>
          {confirm ? (
            <div>
              <button type="button" onClick={() => ask(false)}>
                Anuluj
              </button>{" "}
              <button
                type="button"
                onClick={() => load("reset", {}, "Przywrócono ustawienia")}
              >
                Wyczyść dane
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => ask(true)}>
              Reset demo
            </button>
          )}
        </div>
        <div role="status">{message}</div>
        {settings && (
          <div data-ready className="layout">
            <Report key={`report-${revision}`} budget={settings.budget} />
            <section>
              <p>01 / WARUNKI EMISJI</p>
              <form
                key={revision}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void load(
                    "campaign",
                    {
                      budget: Math.round(Number(f.get("budget")) * 100) * 10000,
                      cpm: Math.round(Number(f.get("cpm")) * 100),
                      cap: Number(f.get("cap")),
                    },
                    "Zapisano w Oracle",
                  );
                }}
              >
                <label>
                  Budżet (zł)
                  <input
                    required
                    type="number"
                    step=".01"
                    min=".01"
                    name="budget"
                    defaultValue={settings.budget / 1e6}
                  />
                </label>
                <label>
                  CPM (zł)
                  <input
                    required
                    type="number"
                    step=".01"
                    min=".01"
                    name="cpm"
                    defaultValue={settings.cpm / 100}
                  />
                </label>
                <label>
                  Limit na sesję
                  <input
                    required
                    type="number"
                    min="1"
                    max="100"
                    name="cap"
                    defaultValue={settings.cap}
                  />
                </label>
                <button className="primary" type="submit">
                  Zapisz kampanię
                </button>
              </form>
            </section>
            <Player key={revision} />
          </div>
        )}
      </main>
    </>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
