import { finish } from "./sso.js";
import { MediaPanel } from "./MediaPanel.js";
import { HousePanel } from "./HousePanel.js";
import {
  Radio,
  Clapperboard,
  RotateCcw,
  SlidersHorizontal,
  Save,
  Orbit,
} from "lucide-react";
import { Report } from "./Report.js";
import { Player, Rolls, HlsPlayer } from "./stream/index.js";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState } from "react";
import "./style.css";
import {
  type Settings,
  campaign,
  film,
} from "../../packages/contracts/index.js";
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
  if (r.status === 400)
    throw Error(
      "Sprawdź kwoty. Po rozpoczęciu emisji zmiana warunków wymaga resetu demo.",
    );
  if (!r.ok)
    throw Error(
      "Nie udało się wykonać operacji. Sprawdź ustawienia i połączenie.",
    );
  return r.json();
}
function App() {
  const [hash, view] = useState(location.hash);
  const avod = hash === "#avod";
  const multi = hash === "#rolls" || hash === "#hls";
  const stream = hash === "#stream" || avod || multi;
  const media = hash === "#media";
  const campaigns = hash === "#campaigns";
  useEffect(() => {
    document.title = media
      ? "Media · PP Stream"
      : campaigns
        ? "Kampanie · PP Ads"
        : stream
          ? "Orbita · PP Stream"
          : "Studio kampanii · PP Ads";
  }, [stream, campaigns, media]);
  const [title, setTitle] = useState("Orbita");
  useEffect(() => {
    void api("stream/film")
      .then(film)
      .then((item) => setTitle(item.title))
      .catch(() => setTitle("Orbita"));
  }, []);
  const [saving, save] = useState(false);
  useEffect(() => {
    const change = () => view(location.hash);
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  const [settings, set] = useState<Settings>();
  const [message, msg] = useState("");
  const [confirm, ask] = useState(false);
  const [revision, bump] = useState(0);
  const load = useCallback(async (path: string, data?: unknown, label = "") => {
    save(true);
    try {
      set(campaign(await api(path, data)));
      if (path === "reset") bump((n) => n + 1);
      msg(label);
      ask(false);
    } catch (e) {
      msg(String(e));
    } finally {
      save(false);
    }
  }, []);
  useEffect(() => {
    if (!stream) void load("campaign");
  }, [load, stream]);
  return (
    <div className={stream ? "app cinema" : "app"}>
      <header>
        <nav aria-label="Widok">
          <div className="brand">
            <Orbit size={30} />
            PP Solutions
          </div>
          <button
            type="button"
            aria-pressed={!stream && !campaigns && !media}
            onClick={() => {
              location.hash = "ads";
            }}
          >
            <Radio />
            <span>PP Ads</span>
          </button>
          <button
            type="button"
            aria-pressed={stream}
            onClick={() => {
              location.hash = "stream";
            }}
          >
            <Clapperboard />
            <span>PP Stream</span>
          </button>
          <button
            type="button"
            aria-pressed={campaigns}
            onClick={() => {
              location.hash = "campaigns";
            }}
          >
            Kampanie
          </button>
          <button
            type="button"
            aria-pressed={media}
            onClick={() => {
              location.hash = "media";
            }}
          >
            Media
          </button>
          <span className="local">Demo lokalne</span>
        </nav>
      </header>
      <main>
        {media ? (
          <MediaPanel />
        ) : campaigns ? (
          <HousePanel />
        ) : (
          <>
            <div className="top">
              <div>
                <h1>{stream ? title : "Studio kampanii"}</h1>
                <p>
                  {stream ? (
                    <>
                      {hash === "#hls"
                        ? "SSAI · 12 s filmu i przerwy reklamowe"
                        : avod
                          ? "Podgląd kampanii własnych · Bez naliczeń"
                          : "Animacja · 1 min 30 s · Bez dźwięku"}{" "}
                      ·{" "}
                      <a
                        style={{ color: "inherit" }}
                        href={avod ? "#stream" : "#avod"}
                      >
                        {avod ? "Wróć do demo" : "Oglądaj z kampaniami"}
                      </a>
                      {location.port === "4322" && (
                        <>
                          {" "}
                          ·{" "}
                          <a style={{ color: "inherit" }} href="#rolls">
                            CSAI
                          </a>{" "}
                          ·{" "}
                          <a style={{ color: "inherit" }} href="#hls">
                            SSAI HLS
                          </a>
                        </>
                      )}
                    </>
                  ) : (
                    "Orbita / PP Solutions · Reklama przed filmem"
                  )}
                </p>
              </div>
              <div className="reset">
                {confirm ? (
                  <div>
                    <button type="button" onClick={() => ask(false)}>
                      Anuluj
                    </button>{" "}
                    <button
                      type="button"
                      onClick={() =>
                        load("reset", {}, "Przywrócono ustawienia")
                      }
                    >
                      Wyczyść dane
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => ask(true)}
                  >
                    <RotateCcw />
                    Reset demo
                  </button>
                )}
              </div>
            </div>
            <div role="status">{message}</div>
            <div data-ready={settings ? true : undefined} className="layout">
              {settings && (
                <>
                  <Report key={`report-${revision}`} budget={settings.budget} />
                  <section className="editor">
                    <h2>
                      <SlidersHorizontal />
                      Warunki emisji
                    </h2>
                    <form
                      key={revision}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void load(
                          "campaign",
                          {
                            budget:
                              Math.round(Number(f.get("budget")) * 100) * 10000,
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
                      <label className="capField">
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
                      <button
                        className="primary"
                        type="submit"
                        disabled={saving}
                      >
                        <Save />
                        Zapisz kampanię
                      </button>
                    </form>
                  </section>
                </>
              )}
              {hash === "#rolls" ? (
                <Rolls />
              ) : hash === "#hls" ? (
                <HlsPlayer />
              ) : (
                <Player
                  key={avod ? "avod" : revision}
                  stream={stream}
                  avod={avod}
                />
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
const root = document.getElementById("root");
if (root) void finish().then(() => createRoot(root).render(<App />));
