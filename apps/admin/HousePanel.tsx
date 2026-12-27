import { nextPage, pageQuery, type PageCursor } from "./page-cursor.js";
import { EventPanel } from "./EventPanel.js";
import { CampaignAudit, money } from "./CampaignAudit.js";
import { loginProvider, login, logout, active, access } from "./sso.js";
import { useEffectEvent, useEffect, useState } from "react";
import type { Fields, House } from "../../packages/contracts/house.js";
import "./house.css";

const labels = {
  draft: "Szkic",
  approved: "Zatwierdzona",
  running: "Uruchomiona",
  paused: "Wstrzymana",
  ended: "Zakończona",
};
const limit = 20;
const date = (time: number) => new Date(time).toISOString();
const messages: Record<number, string> = {
  400: "Sprawdź dane, daty i format spotu.",
  401: "Token nieważny. Rozłącz sesję i podaj poprawny token.",
  403: "Brak uprawnień. Zatwierdzenia dokonuje inny recenzent.",
  404: "Nie znaleziono kampanii lub spotu.",
  409: "Konflikt wersji lub stanu. Otwórz kampanię ponownie.",
  413: "Plik przekracza 10 MiB.",
  415: "Wybierz WebM z obrazem VP9.",
};
async function request(
  token: string,
  path: string,
  init?: RequestInit,
  resource: "campaigns" | "events" = "campaigns",
) {
  const bearer = token === "@sso" && active() ? await access() : token;
  const response = await fetch(`/api/v1/${resource}${path}`, {
    cache: "no-store",
    redirect: "error",
    ...init,
    headers: { Authorization: `Bearer ${bearer}`, ...init?.headers },
  });
  if (!response.ok)
    throw new Error(
      messages[response.status] ?? "Sprawdź stan kampanii przed ponowną próbą.",
    );
  return response;
}
function Preview({ token, id }: { token: string; id: string }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    request(token, `/${id}/spot`, { signal: controller.signal })
      .then((r) => r.blob())
      .then((blob) => {
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, token]);
  if (failed)
    return (
      <p role="alert">Nie można odtworzyć spotu. Otwórz kampanię ponownie.</p>
    );
  return src ? (
    <video
      controls
      muted
      aria-label="Podgląd spotu"
      src={src}
      onError={() => setFailed(true)}
    />
  ) : (
    <p>Pobieranie spotu…</p>
  );
}
function Settings({
  item,
  save,
  dirty,
  onChange,
}: {
  item?: House;
  save: (data: Fields) => void;
  dirty: boolean;
  onChange: () => void;
}) {
  const locked = item && item.status !== "draft" && item.status !== "paused";
  const now = Date.now();
  const text = (name: keyof Fields, label: string, fallback: string) => (
    <label>
      {label}
      <input
        required
        name={name}
        defaultValue={item?.[name] ?? fallback}
        maxLength={80}
      />
    </label>
  );
  const number = (
    name: "priority" | "cap" | "daily" | "budget" | "cpm",
    label: string,
    value: number,
    scale = 1,
  ) => (
    <label>
      {label}
      <input
        required
        name={name}
        type="number"
        defaultValue={item ? item[name] / scale : value}
        min={1 / scale}
        max={scale === 1 ? 100 : 10000}
        step={1 / scale}
      />
    </label>
  );
  return (
    <form
      onChange={onChange}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const read = (key: keyof Fields) => String(form.get(key)).trim();
        const amount = (key: keyof Fields, scale = 1) =>
          Math.round(Number(read(key)) * scale);
        save({
          name: read("name"),
          publisher: read("publisher"),
          placement: read("placement"),
          content: read("content"),
          category: read("category"),
          url: read("url"),
          start: new Date(`${read("start")}Z`).toISOString(),
          end: new Date(`${read("end")}Z`).toISOString(),
          pace: read("pace") === "even" ? "even" : "fast",
          priority: amount("priority"),
          cap: amount("cap"),
          budget: amount("budget", 1e6),
          daily: amount("daily", 1e6),
          cpm: amount("cpm", 100),
        });
      }}
    >
      <fieldset disabled={locked}>
        {text("name", "Nazwa kampanii", "")}
        {text("url", "Adres docelowy", "https://pp.example/spot")}
        {text("publisher", "Wydawca", "PP Stream")}
        {text("placement", "Miejsce emisji", "pre-roll")}
        {text("category", "Kategoria", "science")}
        {text("content", "Treść", "orbita")}
        {(["start", "end"] as const).map((key) => (
          <label key={key}>
            {key === "start" ? "Początek" : "Koniec"} (UTC)
            <input
              name={key}
              type="datetime-local"
              step="0.001"
              required
              defaultValue={
                item
                  ? item[key].slice(0, -1)
                  : date(now + (key === "start" ? 0 : 86400000)).slice(0, 16)
              }
            />
          </label>
        ))}
        {number("budget", "Budżet (zł)", 100, 1e6)}
        {number("daily", "Limit dzienny (zł)", 50, 1e6)}
        {number("cpm", "CPM (zł)", 20, 100)}
        {number("cap", "Limit kontaktów", 2)}
        {number("priority", "Priorytet", 50)}
        <label>
          Tempo emisji
          <select name="pace" defaultValue={item?.pace ?? "even"}>
            <option value="even">Równomierne</option>
            <option value="fast">Jak najszybciej</option>
          </select>
        </label>
      </fieldset>
      {!locked && (
        <button type="submit" className="primary" disabled={!!item && !dirty}>
          {item ? "Zapisz zmiany" : "Utwórz szkic"}
        </button>
      )}
    </form>
  );
}

export function HousePanel() {
  const [token, setToken] = useState("");
  const [pageRows, setRows] = useState<House[]>([]);
  const rows = pageRows.slice(0, limit);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  function resetFilters() {
    setQuery("");
    setStatus("");
  }
  const needle = query.trim().toLocaleLowerCase("pl");
  const visible = rows.filter(
    (row) =>
      (!status || row.status === status) &&
      row.name.toLocaleLowerCase("pl").includes(needle),
  );
  const [cursor, setCursor] = useState<PageCursor>();
  const [selected, select] = useState<House | "new">();
  const [history, setHistory] = useState<House[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const item = selected === "new" ? undefined : selected;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error && Object.values(messages).includes(e.message)
          ? e.message
          : "Operacja niepotwierdzona. Sprawdź stan kampanii przed ponowną próbą.",
      );
    } finally {
      setBusy(false);
    }
  }
  const [generation, remount] = useState(0);
  function open(value?: House | "new") {
    remount((previous) => previous + 1);
    select(value);
    setDirty(false);
    setConfirm(false);
    setHistory(undefined);
    setError("");
  }
  function list(start?: PageCursor, key = token) {
    return run(async () => {
      const result = await request(
        key,
        `?limit=${limit + 1}&${pageQuery(start)}`,
      );
      setRows(await result.json());
      setCursor(start);
      setToken(key);
      open();
    });
  }
  const resume = useEffectEvent(() => list(undefined, "@sso"));
  useEffect(() => {
    if (active()) void resume();
  }, []);
  function write(action: string, data?: Fields | File) {
    run(async () => {
      const headers: Record<string, string> = {};
      if (item) headers["If-Match"] = `"${item.version}"`;
      if (data)
        headers["Content-Type"] =
          data instanceof File ? "video/webm" : "application/json";
      const result = await request(token, item ? `/${item.id}/${action}` : "", {
        method: "POST",
        headers,
        body: data instanceof File ? data : JSON.stringify(data),
      });
      const next: House = await result.json();
      open(next);
      if (!item) resetFilters();
      if (!item && cursor) {
        setCursor(undefined);
        setRows([next]);
        try {
          const first = await request(token, `?limit=${limit + 1}&offset=0`);
          setRows(await first.json());
        } catch {
          setError("Szkic zapisany. Odśwież listę kampanii.");
        }
        return;
      }
      setRows((old) =>
        item
          ? old.map((row) => (row.id === next.id ? next : row))
          : [next, ...old].slice(0, limit + 1),
      );
    });
  }
  function loadHistory(previous: House[] = []) {
    run(async () => {
      const result = await request(
        token,
        `/${item?.id}/history?limit=${limit}${previous.length ? `&after=${previous.at(-1)?.version}` : "&offset=0"}`,
      );
      setHistory([...previous, ...(await result.json())]);
    });
  }
  return (
    <div className="house">
      <div className="top">
        <div>
          <h1>Kampanie własne</h1>
          <p>PP Solutions · Środowisko lokalne</p>
        </div>
        {token && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (active()) {
                void run(logout);
                return;
              }
              setToken("");
              resetFilters();
              setRows([]);
              open();
            }}
          >
            {active() ? "Wyloguj SSO" : "Rozłącz"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy} aria-busy={busy}>
        {token && (
          <EventPanel
            key={token}
            request={(path, init) => request(token, path, init, "events")}
          />
        )}
        {!token ? (
          <section className="house-login">
            <h2>Dostęp do kampanii</h2>
            <button
              type="button"
              onClick={() => void run(active() ? logout : login)}
            >
              {active() ? "Wyloguj SSO" : `Zaloguj przez ${loginProvider}`}
            </button>
            <p>
              Użyj tokenu autora lub recenzenta. Po odświeżeniu strony podaj go
              ponownie.
            </p>
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.querySelector("input");
                if (input) {
                  list(undefined, input.value.trim());
                  input.value = "";
                }
              }}
            >
              <label>
                Token lokalny
                <input type="password" autoComplete="off" required />
              </label>
              <button type="submit" className="primary">
                Połącz
              </button>
            </form>
          </section>
        ) : (
          <div className="house-grid">
            <section>
              <div className="house-row">
                <button
                  type="button"
                  className="primary"
                  onClick={() => open("new")}
                >
                  Nowa kampania
                </button>
                <button type="button" onClick={() => list()}>
                  Odśwież
                </button>
              </div>
              <fieldset className="house-filter">
                <legend>Filtry na stronie {cursor?.number ?? 1}</legend>
                <label>
                  Szukaj po nazwie
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <label>
                  Stan kampanii
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">Wszystkie</option>
                    {Object.entries(labels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </fieldset>
              <div className="house-row">
                <small role="status">
                  {visible.length} z {rows.length}
                </small>
                {(query || status) && (
                  <button type="button" onClick={resetFilters}>
                    Wyczyść filtry
                  </button>
                )}
              </div>
              {rows.length > 0 && visible.length === 0 && (
                <p>Brak dopasowań na tej stronie.</p>
              )}
              {rows.length === 0 && <p>Brak kampanii na tej stronie.</p>}
              {visible.map((row) => (
                <button
                  type="button"
                  className="house-entry"
                  aria-current={row.id === item?.id}
                  key={row.id}
                  onClick={() =>
                    run(async () =>
                      open(await (await request(token, `/${row.id}`)).json()),
                    )
                  }
                >
                  {row.name}
                  <small>
                    {labels[row.status]} · v{row.version}
                  </small>
                  <small>
                    Budżet {money(row.budget)} ·{" "}
                    {row.spot ? "Spot WebM" : "Brak spotu"}
                  </small>
                </button>
              ))}
              <div className="house-row">
                {cursor && (
                  <button type="button" onClick={() => list(cursor.previous)}>
                    Poprzednia
                  </button>
                )}
                {pageRows.length > limit && (
                  <button
                    type="button"
                    onClick={() => list(nextPage(rows[limit - 1].id, cursor))}
                  >
                    Następna
                  </button>
                )}
              </div>
            </section>
            {!selected ? (
              <section>
                <h2>Wybierz kampanię lub utwórz szkic</h2>
                <p>
                  Autor ustala warunki emisji i przesyła spot. Po akceptacji
                  przez recenzenta autor może uruchomić kampanię.
                </p>
              </section>
            ) : (
              <section key={generation}>
                <h2>
                  {item ? labels[item.status] : "Nowy szkic"}
                  {item && <span>Wersja {item.version}</span>}
                </h2>
                {item && (
                  <>
                    <h3>{item.name}</h3>
                    <CampaignAudit
                      daily={(day) =>
                        request(token, `/${item.id}/daily/${day}`, {
                          signal: AbortSignal.timeout(8000),
                        })
                      }
                      key={item.id}
                      id={item.id}
                      budget={item.budget}
                      load={() =>
                        request(token, `/${item.id}/audit`, {
                          signal: AbortSignal.timeout(8000),
                        })
                      }
                    />
                    <h3>Kreacja</h3>
                    {!item.spot && <p>Brak spotu</p>}
                    {item.spot && <Preview token={token} id={item.id} />}
                    {item.status === "draft" && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const file = new FormData(e.currentTarget).get(
                            "spot",
                          );
                          if (
                            file instanceof File &&
                            file.size > 0 &&
                            file.size <= 10485760
                          )
                            write("spot", file);
                          else setError("Wybierz niepusty plik do 10 MiB.");
                        }}
                      >
                        <label>
                          Plik WebM · VP9, 10 s, do 10 MiB
                          <input
                            name="spot"
                            required
                            type="file"
                            accept="video/webm"
                          />
                        </label>
                        <button type="submit" disabled={dirty}>
                          Prześlij spot
                        </button>
                      </form>
                    )}
                    <div className="house-row">
                      {item.status === "draft" && item.spot && (
                        <button
                          type="button"
                          disabled={dirty}
                          onClick={() => write("approve")}
                        >
                          Zatwierdź
                        </button>
                      )}
                      {(item.status === "approved" ||
                        item.status === "paused") && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => write("start")}
                        >
                          {item.status === "paused" ? "Wznów" : "Uruchom"}
                        </button>
                      )}
                      {item.status === "running" && (
                        <button type="button" onClick={() => write("pause")}>
                          Wstrzymaj
                        </button>
                      )}
                      {item.status !== "draft" &&
                        item.status !== "ended" &&
                        (confirm ? (
                          <>
                            <button type="button" onClick={() => write("end")}>
                              Potwierdź zakończenie
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirm(false)}
                            >
                              Anuluj
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirm(true)}
                          >
                            Zakończ
                          </button>
                        ))}
                      <button
                        type="button"
                        onClick={() =>
                          history ? setHistory(undefined) : loadHistory()
                        }
                      >
                        {history ? "Ukryj historię" : "Historia zmian"}
                      </button>
                    </div>
                    {history && (
                      <>
                        <ol>
                          {history.map((row) => (
                            <li key={row.version}>
                              v{row.version} · {labels[row.status]} ·{" "}
                              {row.actor} ·{" "}
                              {new Date(row.updated).toLocaleString("pl-PL")}
                            </li>
                          ))}
                        </ol>
                        {history.length > 0 &&
                          history.length % limit === 0 &&
                          history.at(-1)?.version !== 1 && (
                            <button
                              type="button"
                              onClick={() => loadHistory(history)}
                            >
                              Starsze zmiany
                            </button>
                          )}
                      </>
                    )}
                  </>
                )}
                <Settings
                  item={item}
                  save={(fields) => {
                    if (fields.start >= fields.end)
                      setError("Koniec musi przypadać po początku emisji.");
                    else if (
                      fields.daily > fields.budget ||
                      fields.daily < fields.cpm * 10
                    )
                      setError(
                        "Limit dzienny musi pokryć jedną emisję i mieścić się w budżecie.",
                      );
                    else write("edit", fields);
                  }}
                  dirty={dirty}
                  onChange={() => setDirty(true)}
                />
              </section>
            )}
          </div>
        )}
      </fieldset>
    </div>
  );
}
