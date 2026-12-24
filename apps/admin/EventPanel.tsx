import { nextPage, pageQuery, type PageCursor } from "./page-cursor.js";
import { useState } from "react";
const states = {
  pending: "W kolejce",
  processing: "W toku",
  retry: "Oczekuje na ponowienie",
  done: "Zakończone",
  dead: "Wyczerpane próby",
};
const actions: Record<string, string> = {
  claimed: "Pobranie",
  reclaimed: "Przejęcie",
  done: "Zakończenie",
  retry: "Kolejna próba",
  dead: "Wyczerpane próby",
  replay: "Ręczne ponowienie",
};
type Item = {
  id: string;
  status: keyof typeof states;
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
const date = (ms: number) => new Date(ms).toLocaleString("pl-PL");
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
          Nowsze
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
          Starsze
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
          Przetwarzanie zdarzeń
        </button>
        {busy && <span role="status">Łączenie…</span>}
        {sent && <span role="status">Zlecono ponowienie.</span>}
        {error && (
          <span role="alert">
            Nie udało się potwierdzić stanu. Sprawdź dostęp i odśwież listę
            przed kolejną próbą.
          </span>
        )}
      </div>
      {events && (
        <section style={{ marginBottom: 20, overflowWrap: "anywhere" }}>
          <h2>Przetwarzanie zdarzeń</h2>
          <div className="house-row">
            <label>
              Stan zdarzenia
              <select
                value={filter}
                onChange={(e) => {
                  const value = e.target.value;
                  setFilter(value);
                  void run(() => list(undefined, value));
                }}
              >
                <option value="">Wszystkie</option>
                {Object.entries(states).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void run(() => list())}>
              Odśwież zdarzenia
            </button>
          </div>
          <div className="house-grid">
            <div>
              {!events.items.length && <p>Brak zdarzeń.</p>}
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
                    {date(event.created)} · Próby {event.attempts}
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
                <h3>Historia zdarzenia</h3>
                <p>Kampania {history.event.campaign}</p>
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
                        Uzasadnienie ponowienia
                        <input
                          name="reason"
                          required
                          pattern=".*\S.*"
                          maxLength={125}
                          autoComplete="off"
                        />
                      </label>
                      <button type="submit" className="primary">
                        Ponów przetwarzanie
                      </button>
                    </form>
                  )}
                {!history.items.length && <p>Brak wpisów.</p>}
                {history.items.map((entry) => (
                  <p key={entry.seq}>
                    <strong>{actions[entry.action] ?? entry.action}</strong> ·{" "}
                    {date(entry.at)}
                    {entry.attempt > 0 && ` · Próba ${entry.attempt}`}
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
              <p>Wybierz zdarzenie, by sprawdzić historię prób.</p>
            )}
          </div>
        </section>
      )}
    </fieldset>
  );
}
