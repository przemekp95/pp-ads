import { t } from "./language.js";
import { useEffect, useState, useRef } from "react";
import { useViewerHistory } from "./history.js";

type Movie = {
  title: string;
  name: string;
  series: string | null;
  episode: number | null;
};
async function request(path: string, body: unknown = {}) {
  const response = await fetch("/api/v1/vod/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    keepalive: path.endsWith("/close"),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("VOD");
  return response;
}
type Audio = {
  id: string;
  language: string;
  audioDescription: boolean;
  active: boolean;
};
function Playback({ movie }: { movie: Movie }) {
  const [video, attach] = useState<HTMLVideoElement | null>(null);
  const [failed, fail] = useState(false);
  const [message, setMessage] = useState<[string, string]>();
  const [audio, setAudio] = useState<Audio[]>([]);
  const change = useRef<(id: string) => void>(() => {});
  const { remove, withdraw } = useViewerHistory(video, movie.title);
  useEffect(() => {
    if (!video) return;
    let active = true;
    let timer: number | undefined;
    let dispose: (() => void) | undefined;
    let id = "";
    function leave(event: PageTransitionEvent) {
      if (!event.persisted) stop();
    }
    function stop() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
      if (id) void request(id + "/close").catch(() => {});
      dispose?.();
    }
    function error() {
      if (active) {
        stop();
        fail(true);
      }
    }
    async function renew() {
      await request(id + "/renew");
      if (active)
        timer = window.setTimeout(() => void renew().catch(error), 60000);
    }
    async function start(videoElement: HTMLVideoElement) {
      const { RxPlayer } = await import("./rx.js");
      if (!active) return;
      id = (await (await request("start", { title: movie.title })).json()).id;
      if (!active) {
        void request(id + "/close").catch(() => {});
        return;
      }
      timer = window.setTimeout(() => void renew().catch(error), 60000);
      const player = new RxPlayer({ videoElement });
      dispose = () => player.dispose();
      change.current = (id) => player.setAudioTrack(id);
      player.addEventListener("availableAudioTracksChange", (tracks) =>
        setAudio(tracks),
      );
      player.addEventListener("audioTrackChange", () =>
        setAudio(player.getAvailableAudioTracks()),
      );
      player.addEventListener("error", error);
      player.loadVideo({
        url: new URL("/api/v1/vod/" + id + "/manifest.mpd", location.origin)
          .href,
        transport: "dash",
        keySystems: [
          {
            type: "org.w3.clearkey",
            getLicenseConfig: { retry: 0 },
            getLicense: async (message) => {
              const challenge = JSON.parse(new TextDecoder().decode(message));
              return (await request(id + "/license", challenge)).arrayBuffer();
            },
          },
        ],
      });
    }
    window.addEventListener("pagehide", leave);
    void start(video).catch(error);
    return stop;
  }, [video, movie.title]);
  if (failed)
    return (
      <p role="alert">
        {t(
          "Nie można odtworzyć chronionego filmu. Sprawdź dostęp i obsługę EME.",
          "Cannot play this protected video. Check your access and browser support for EME.",
        )}
      </p>
    );
  return (
    <>
      <video
        aria-label={movie.name}
        ref={attach}
        controls
        playsInline
        style={{ width: "100%" }}
      >
        <track
          kind="captions"
          srcLang="pl"
          label={t("Polski", "Polish")}
          src="/vod-pl.vtt"
        />
        <track kind="captions" srcLang="en" label="English" src="/vod-en.vtt" />
      </video>
      <div className="media-actions">
        {audio.map((a) => (
          <button
            type="button"
            key={a.id}
            aria-pressed={a.active}
            onClick={() => change.current(a.id)}
          >
            {a.language === "en" || a.language === "eng"
              ? "English"
              : t("Polski", "Polish")}
            {a.audioDescription
              ? t(" · Audiodeskrypcja", " · Audio description")
              : ""}
          </button>
        ))}
      </div>
      <p>
        {t(
          "Ścieżki testowe zawierają sygnały dźwiękowe. Napisy wybierzesz w odtwarzaczu.",
          "The test tracks contain audio tones. Choose captions in the player.",
        )}
      </p>
      <button
        type="button"
        onClick={() =>
          void remove().then(
            () =>
              setMessage(["Historia usunięta.", "Viewing history deleted."]),
            () =>
              setMessage([
                "Usunięcie historii nie powiodło się.",
                "Could not delete viewing history.",
              ]),
          )
        }
      >
        {t("Usuń historię filmu", "Delete viewing history for this video")}
      </button>
      {withdraw && (
        <button
          type="button"
          onClick={() =>
            void withdraw().then(
              () =>
                setMessage([
                  "Historia wyłączona i usunięta.",
                  "Viewing history disabled and deleted.",
                ]),
              () =>
                setMessage([
                  "Brak potwierdzenia. Ponów wycofanie zgody.",
                  "Could not confirm consent withdrawal. Try again.",
                ]),
            )
          }
        >
          {t(
            "Wycofaj zgodę i usuń całą historię",
            "Withdraw consent and delete all viewing history",
          )}
        </button>
      )}
      <p role="status">{message && t(...message)}</p>
    </>
  );
}
export function Vod() {
  const [query, search] = useState({ q: "", after: "" });
  const [items, setItems] = useState<Movie[]>([]);
  const [next, setNext] = useState("");
  const [selected, select] = useState<Movie>();
  const [state, status] = useState<[string, string]>();
  useEffect(() => {
    let active = true;
    status(["Pobieranie…", "Loading…"]);
    setNext("");
    void request("catalog", query)
      .then((r) => r.json())
      .then((page) => {
        if (!active) return;
        setItems((previous) =>
          query.after ? [...previous, ...page.items] : page.items,
        );
        status(
          page.items.length
            ? undefined
            : ["Brak dostępnych filmów.", "No videos available."],
        );
        setNext(page.next);
      })
      .catch(() => {
        if (active)
          status(["Katalog jest niedostępny.", "The catalog is unavailable."]);
      });
    return () => {
      active = false;
    };
  }, [query]);
  return (
    <section className="media-panel">
      <h1>{selected?.name ?? t("Katalog VOD", "VOD catalog")}</h1>
      {selected ? (
        <>
          <div className="media-actions">
            <button type="button" onClick={() => select(undefined)}>
              {t("Wróć do katalogu", "Back to catalog")}
            </button>
          </div>
          <Playback movie={selected} />
        </>
      ) : (
        <>
          <label>
            {t("Film lub seria", "Video or series")}
            <input
              value={query.q}
              maxLength={200}
              onChange={(event) => {
                setItems([]);
                search({ q: event.target.value, after: "" });
              }}
            />
          </label>
          <p role="status">{state && t(...state)}</p>
          <div className="media-actions">
            {items.map((movie) => (
              <button
                type="button"
                key={movie.title}
                onClick={() => select(movie)}
              >
                {movie.name}
                {movie.series &&
                  " · " +
                    movie.series.slice(3) +
                    t(" · odc. ", " · ep. ") +
                    movie.episode}
              </button>
            ))}
          </div>
          {next && (
            <button
              type="button"
              onClick={() => search({ ...query, after: next })}
            >
              {t("Więcej filmów", "More videos")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
