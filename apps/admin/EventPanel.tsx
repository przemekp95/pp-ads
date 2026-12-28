import { t, locale } from "./language.js";
import { nextPage, pageQuery, type PageCursor } from "./page-cursor.js";
import { useState } from "react";
const eventStates = () => ({
  pending: t("W kolejce", "Queued"),
  processing: t("W toku", "Processing"),
  retry: t("Oczekuje na ponowienie", "Waiting to retry"),
  done: t("Zakończone", "Completed"),
  dead: t("Wyczerpane próby", "Retries exhausted"),
});
const eventActions = (): Record<string, string> => ({
  claimed: t("Pobranie", "Claimed"),
  reclaimed: t("Przejęcie", "Reclaimed"),
  done: t("Zakończenie", "Completed"),
  retry: t("Kolejna próba", "Retry"),
  dead: t("Wyczerpane próby", "Retries exhausted"),
  replay: t("Ręczne ponowienie", "Manual replay"),
});
type Item = {
  id: string;
  status: keyof ReturnType<typeof eventStates>;
  attempts: number;
  created: number;
  type: string;
  campaign: string;
};
type Entry = {
  seq: string;
  action: string;
  at: number;
  attempt: number;
  actor: string | null;
  reason: string | null;
};
type Page<T> = { items: T[]; more: boolean; cursor?: PageCursor };
const date = (ms: number) => new Date(ms).toLocaleString(locale());
function Pages({
  page,
  load,
}: {
  page: Page<Item | Entry>;
  load: (cursor?: PageCursor) => void;
}) {
  const last = page.items.at(-1);
  return (
    <div className="house-row">
      {page.cursor && (
        <button type="button" onClick={() => load(page.cursor?.previous)}>
          {t("Nowsze", "Newer")}
        </button>
      )}
      {page.more && last && (
        <button
          type="button"
          onClick={() =>
            load(
              nextPage(
                "seq" in last ? last.seq : `${last.created}:${last.id}`,
                page.cursor,
              ),
            )
          }
        >
          {t("Starsze", "Older")}
        </button>
      )}
    </div>
  );
}
export function EventPanel({
  request,
}: {
  request: (path: string, init?: RequestInit) => Promise<Response>;
}) {
  const states = eventStates();
  const actions = eventActions();
  const [events, setEvents] = useState<Page<Item> & { canReplay: boolean }>();
  const [history, setHistory] = useState<Page<Entry> & { event: Item }>();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [sent, setSent] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(false);
    setSent(false);
    try {
      await work();
    } catch {
      setError(true);
      setEvents(undefined);
      setHistory(undefined);
    } finally {
      setBusy(false);
    }
  }
  async function list(cursor?: PageCursor, status = filter) {
    const response = await request(
      `?${pageQuery(cursor)}${status ? `&status=${status}` : ""}`,
    );
    setEvents({ ...(await response.json()), cursor });
    setHistory(undefined);
  }
  function inspect(event: Item, cursor?: PageCursor) {
    void run(async () => {
      const response = await request(
        `/${encodeURIComponent(event.id)}/history?${pageQuery(cursor)}`,
      );
      setHistory({ ...(await response.json()), event, cursor });
    });
  }
  const latest = history?.items[0];
  return (
    <fieldset disabled={busy} aria-busy={busy}>
      <div className="house-row">
        <button
          type="button"
          aria-expanded={!!events}
          onClick={() => {
            if (events) {
              setEvents(undefined);
              setHistory(undefined);
              setSent(false);
            } else void run(() => list());
          }}
        >
          {t("Przetwarzanie zdarzeń", "Event processing")}
        </button>
        {busy && <span role="status">{t("Łączenie…", "Connecting…")}</span>}
        {sent && (
          <span role="status">
            {t("Zlecono ponowienie.", "Replay requested.")}
          </span>
        )}
        {error && (
          <span role="alert">
            {t(
              "Nie udało się potwierdzić stanu. Sprawdź dostęp i odśwież listę przed kolejną próbą.",
              "Unable to confirm the status. Check your access and refresh the list before trying again.",
            )}
          </span>
        )}
      </div>
      {events && (
        <section style={{ marginBottom: 20, overflowWrap: "anywhere" }}>
          <h2>{t("Przetwarzanie zdarzeń", "Event processing")}</h2>
          <div className="house-row">
            <label>
              {t("Stan zdarzenia", "Event status")}
              <select
                value={filter}
                onChange={(e) => {
                  const value = e.target.value;
                  setFilter(value);
                  void run(() => list(undefined, value));
                }}
              >
                <option value="">{t("Wszystkie", "All")}</option>
                {Object.entries(states).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void run(() => list())}>
              {t("Odśwież zdarzenia", "Refresh events")}
            </button>
          </div>
          <div className="house-grid">
            <div>
              {!events.items.length && (
                <p>{t("Brak zdarzeń.", "No events.")}</p>
              )}
              {events.items.map((event) => (
                <button
                  type="button"
                  key={event.id}
                  className="house-entry"
                  aria-current={event.id === history?.event.id}
                  onClick={() => inspect(event)}
                >
                  {event.type} · {states[event.status]}
                  <small>
                    {date(event.created)} {t("· Próby", "· Attempts")}{" "}
                    {event.attempts}
                  </small>
                  <small>{event.id}</small>
                </button>
              ))}
              <Pages
                page={events}
                load={(cursor) => void run(() => list(cursor))}
              />
            </div>
            {history ? (
              <div key={history.event.id}>
                <h3>{t("Historia zdarzenia", "Event history")}</h3>
                <p>
                  {t("Kampania", "Campaign")} {history.event.campaign}
                </p>
                {events.canReplay &&
                  history.event.status === "dead" &&
                  !history.cursor &&
                  latest?.action === "dead" && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const reason = String(
                          new FormData(e.currentTarget).get("reason"),
                        ).trim();
                        void run(async () => {
                          await request(
                            "/" +
                              encodeURIComponent(history.event.id) +
                              "/replay",
                            {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                reason,
                                deadSeq: latest.seq,
                              }),
                            },
                          );
                          setSent(true);
                          await list();
                        });
                      }}
                    >
                      <label>
                        {t("Uzasadnienie ponowienia", "Reason for replay")}
                        <input
                          name="reason"
                          required
                          pattern=".*\S.*"
                          maxLength={125}
                          autoComplete="off"
                        />
                      </label>
                      <button type="submit" className="primary">
                        {t("Ponów przetwarzanie", "Replay event")}
                      </button>
                    </form>
                  )}
                {!history.items.length && (
                  <p>{t("Brak wpisów.", "No entries.")}</p>
                )}
                {history.items.map((entry) => (
                  <p key={entry.seq}>
                    <strong>{actions[entry.action] ?? entry.action}</strong> ·{" "}
                    {date(entry.at)}
                    {entry.attempt > 0 &&
                      t(
                        ` · Próba ${entry.attempt}`,
                        ` · Attempt ${entry.attempt}`,
                      )}
                    {entry.actor && (
                      <>
                        <br />
                        {entry.actor} · {entry.reason}
                      </>
                    )}
                  </p>
                ))}
                <Pages
                  page={history}
                  load={(cursor) => inspect(history.event, cursor)}
                />
              </div>
            ) : (
              <p>
                {t(
                  "Wybierz zdarzenie, by sprawdzić historię prób.",
                  "Select an event to see its attempt history.",
                )}
              </p>
            )}
          </div>
        </section>
      )}
    </fieldset>
  );
}
