import { t, locale } from "./language.js";
import { nextPage, pageQuery, type PageCursor } from "./page-cursor.js";
import { EventPanel } from "./EventPanel.js";
import { CampaignAudit, money } from "./CampaignAudit.js";
import { loginProvider, login, logout, active, access } from "./sso.js";
import { useEffectEvent, useEffect, useState } from "react";
import type { Fields, House } from "../../packages/contracts/house.js";
import "./house.css";

const campaignLabels = () => ({
  draft: t("Szkic", "Draft"),
  approved: t("Zatwierdzona", "Approved"),
  running: t("Uruchomiona", "Running"),
  paused: t("Wstrzymana", "Paused"),
  ended: t("Zakończona", "Ended"),
});
const limit = 20;
const date = (time: number) => new Date(time).toISOString();
class CampaignError extends Error {
  constructor(readonly status: number) {
    super();
  }
}
type Issue = number | "saved" | "dates" | "daily" | "file" | "unknown";
const messages = (): Record<Issue, string> => ({
  unknown: t(
    "Operacja niepotwierdzona. Sprawdź stan kampanii przed ponowną próbą.",
    "Unable to confirm the operation. Check the campaign status before trying again.",
  ),
  saved: t(
    "Szkic zapisany. Odśwież listę kampanii.",
    "Draft saved. Refresh the campaign list.",
  ),
  file: t(
    "Wybierz niepusty plik do 10 MiB.",
    "Choose a non-empty file up to 10 MiB.",
  ),
  dates: t(
    "Koniec musi przypadać po początku emisji.",
    "Delivery must end after it starts.",
  ),
  daily: t(
    "Limit dzienny musi pokryć jedną emisję i mieścić się w budżecie.",
    "The daily limit must cover one impression and stay within the budget.",
  ),

  400: t(
    "Sprawdź dane, daty i format spotu.",
    "Check the campaign details, dates and ad format.",
  ),
  401: t(
    "Token nieważny. Rozłącz sesję i podaj poprawny token.",
    "Invalid token. Disconnect and enter a valid token.",
  ),
  403: t(
    "Brak uprawnień. Zatwierdzenia dokonuje inny recenzent.",
    "Access denied. A different reviewer must approve this campaign.",
  ),
  404: t("Nie znaleziono kampanii lub spotu.", "Campaign or ad not found."),
  409: t(
    "Konflikt wersji lub stanu. Otwórz kampanię ponownie.",
    "Version or status conflict. Reopen the campaign.",
  ),
  413: t("Plik przekracza 10 MiB.", "The file exceeds 10 MiB."),
  415: t("Wybierz WebM z obrazem VP9.", "Choose a WebM file with VP9 video."),
});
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
  if (!response.ok) throw new CampaignError(response.status);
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
      <p role="alert">
        {t(
          "Nie można odtworzyć spotu. Otwórz kampanię ponownie.",
          "Unable to play the ad. Reopen the campaign.",
        )}
      </p>
    );
  return src ? (
    <video
      controls
      muted
      aria-label={t("Podgląd spotu", "Ad preview")}
      src={src}
      onError={() => setFailed(true)}
    />
  ) : (
    <p>{t("Pobieranie spotu…", "Loading ad…")}</p>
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
        {text("name", t("Nazwa kampanii", "Campaign name"), "")}
        {text(
          "url",
          t("Adres docelowy", "Destination URL"),
          "https://pp.example/spot",
        )}
        {text("publisher", t("Wydawca", "Publisher"), "PP Stream")}
        {text("placement", t("Miejsce emisji", "Placement"), "pre-roll")}
        {text("category", t("Kategoria", "Category"), "science")}
        {text("content", t("Treść", "Content"), "orbita")}
        {(["start", "end"] as const).map((key) => (
          <label key={key}>
            {key === "start" ? t("Początek", "Start") : t("Koniec", "End")}{" "}
            (UTC)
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
        {number("budget", t("Budżet (zł)", "Budget (PLN)"), 100, 1e6)}
        {number("daily", t("Limit dzienny (zł)", "Daily limit (PLN)"), 50, 1e6)}
        {number("cpm", t("CPM (zł)", "CPM (PLN)"), 20, 100)}
        {number("cap", t("Limit kontaktów", "Frequency cap"), 2)}
        {number("priority", t("Priorytet", "Priority"), 50)}
        <label>
          {t("Tempo emisji", "Delivery pace")}
          <select name="pace" defaultValue={item?.pace ?? "even"}>
            <option value="even">{t("Równomierne", "Even")}</option>
            <option value="fast">
              {t("Jak najszybciej", "As fast as possible")}
            </option>
          </select>
        </label>
      </fieldset>
      {!locked && (
        <button type="submit" className="primary" disabled={!!item && !dirty}>
          {item
            ? t("Zapisz zmiany", "Save changes")
            : t("Utwórz szkic", "Create draft")}
        </button>
      )}
    </form>
  );
}

export function HousePanel() {
  const labels = campaignLabels();
  const [token, setToken] = useState("");
  const [pageRows, setRows] = useState<House[]>([]);
  const rows = pageRows.slice(0, limit);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  function resetFilters() {
    setQuery("");
    setStatus("");
  }
  const needle = query.trim().toLocaleLowerCase(locale());
  const visible = rows.filter(
    (row) =>
      (!status || row.status === status) &&
      row.name.toLocaleLowerCase(locale()).includes(needle),
  );
  const [cursor, setCursor] = useState<PageCursor>();
  const [selected, select] = useState<House | "new">();
  const [history, setHistory] = useState<House[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Issue>();
  const alerts = messages();
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const item = selected === "new" ? undefined : selected;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(e instanceof CampaignError ? e.status : "unknown");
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
    setError(undefined);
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
          setError("saved");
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
          <h1>{t("Kampanie własne", "House campaigns")}</h1>
          <p>
            {t(
              "PP Solutions · Środowisko lokalne",
              "PP Solutions · Local environment",
            )}
          </p>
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
            {active()
              ? t("Wyloguj SSO", "Sign out of SSO")
              : t("Rozłącz", "Disconnect")}
          </button>
        )}
      </div>
      {error !== undefined && (
        <p role="alert">{alerts[error] ?? alerts.unknown}</p>
      )}
      <fieldset disabled={busy} aria-busy={busy}>
        {token && (
          <EventPanel
            key={token}
            request={(path, init) => request(token, path, init, "events")}
          />
        )}
        {!token ? (
          <section className="house-login">
            <h2>{t("Dostęp do kampanii", "Campaign access")}</h2>
            <button
              type="button"
              onClick={() => void run(active() ? logout : login)}
            >
              {active()
                ? t("Wyloguj SSO", "Sign out of SSO")
                : t(
                    `Zaloguj przez ${loginProvider}`,
                    `Sign in with ${loginProvider}`,
                  )}
            </button>
            <p>
              {t(
                "Użyj tokenu autora lub recenzenta. Po odświeżeniu strony podaj go ponownie.",
                "Use an author or reviewer token. Enter it again after refreshing the page.",
              )}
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
                {t("Token lokalny", "Local token")}
                <input type="password" autoComplete="off" required />
              </label>
              <button type="submit" className="primary">
                {t("Połącz", "Connect")}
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
                  {t("Nowa kampania", "New campaign")}
                </button>
                <button type="button" onClick={() => list()}>
                  {t("Odśwież", "Refresh")}
                </button>
              </div>
              <fieldset className="house-filter">
                <legend>
                  {t("Filtry na stronie", "Filters for page")}{" "}
                  {cursor?.number ?? 1}
                </legend>
                <label>
                  {t("Szukaj po nazwie", "Search by name")}
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <label>
                  {t("Stan kampanii", "Campaign status")}
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">{t("Wszystkie", "All")}</option>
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
                  {visible.length} {t("z", "of")} {rows.length}
                </small>
                {(query || status) && (
                  <button type="button" onClick={resetFilters}>
                    {t("Wyczyść filtry", "Clear filters")}
                  </button>
                )}
              </div>
              {rows.length > 0 && visible.length === 0 && (
                <p>
                  {t(
                    "Brak dopasowań na tej stronie.",
                    "No matches on this page.",
                  )}
                </p>
              )}
              {rows.length === 0 && (
                <p>
                  {t(
                    "Brak kampanii na tej stronie.",
                    "No campaigns on this page.",
                  )}
                </p>
              )}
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
                    {t("Budżet", "Budget")} {money(row.budget)} ·{" "}
                    {row.spot
                      ? t("Spot WebM", "WebM ad")
                      : t("Brak spotu", "No ad")}
                  </small>
                </button>
              ))}
              <div className="house-row">
                {cursor && (
                  <button type="button" onClick={() => list(cursor.previous)}>
                    {t("Poprzednia", "Previous")}
                  </button>
                )}
                {pageRows.length > limit && (
                  <button
                    type="button"
                    onClick={() => list(nextPage(rows[limit - 1].id, cursor))}
                  >
                    {t("Następna", "Next")}
                  </button>
                )}
              </div>
            </section>
            {!selected ? (
              <section>
                <h2>
                  {t(
                    "Wybierz kampanię lub utwórz szkic",
                    "Select a campaign or create a draft",
                  )}
                </h2>
                <p>
                  {t(
                    "Autor ustala warunki emisji i przesyła spot. Po akceptacji przez recenzenta autor może uruchomić kampanię.",
                    "The author sets delivery options and uploads the ad. Once a reviewer approves it, the author can start the campaign.",
                  )}
                </p>
              </section>
            ) : (
              <section key={generation}>
                <h2>
                  {item ? labels[item.status] : t("Nowy szkic", "New draft")}
                  {item && (
                    <span>
                      {t("Wersja", "Version")} {item.version}
                    </span>
                  )}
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
                    <h3>{t("Kreacja", "Creative")}</h3>
                    {!item.spot && <p>{t("Brak spotu", "No ad")}</p>}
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
                          else setError("file");
                        }}
                      >
                        <label>
                          {t(
                            "Plik WebM · VP9, 10 s, do 10 MiB",
                            "WebM file · VP9, 10 s, up to 10 MiB",
                          )}
                          <input
                            name="spot"
                            required
                            type="file"
                            accept="video/webm"
                          />
                        </label>
                        <button type="submit" disabled={dirty}>
                          {t("Prześlij spot", "Upload ad")}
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
                          {t("Zatwierdź", "Approve")}
                        </button>
                      )}
                      {(item.status === "approved" ||
                        item.status === "paused") && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => write("start")}
                        >
                          {item.status === "paused"
                            ? t("Wznów", "Resume")
                            : t("Uruchom", "Start")}
                        </button>
                      )}
                      {item.status === "running" && (
                        <button type="button" onClick={() => write("pause")}>
                          {t("Wstrzymaj", "Pause")}
                        </button>
                      )}
                      {item.status !== "draft" &&
                        item.status !== "ended" &&
                        (confirm ? (
                          <>
                            <button type="button" onClick={() => write("end")}>
                              {t("Potwierdź zakończenie", "Confirm end")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirm(false)}
                            >
                              {t("Anuluj", "Cancel")}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirm(true)}
                          >
                            {t("Zakończ", "End campaign")}
                          </button>
                        ))}
                      <button
                        type="button"
                        onClick={() =>
                          history ? setHistory(undefined) : loadHistory()
                        }
                      >
                        {history
                          ? t("Ukryj historię", "Hide history")
                          : t("Historia zmian", "Change history")}
                      </button>
                    </div>
                    {history && (
                      <>
                        <ol>
                          {history.map((row) => (
                            <li key={row.version}>
                              v{row.version} · {labels[row.status]} ·{" "}
                              {row.actor} ·{" "}
                              {new Date(row.updated).toLocaleString(locale())}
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
                              {t("Starsze zmiany", "Older changes")}
                            </button>
                          )}
                      </>
                    )}
                  </>
                )}
                <Settings
                  item={item}
                  save={(fields) => {
                    if (fields.start >= fields.end) setError("dates");
                    else if (
                      fields.daily > fields.budget ||
                      fields.daily < fields.cpm * 10
                    )
                      setError("daily");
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
