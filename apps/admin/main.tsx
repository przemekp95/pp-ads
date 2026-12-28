import { Lab } from "./Lab.js";
import { destination } from "./routes.js";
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
import { Vod, Player, Rolls, HlsPlayer, DashPlayer } from "./stream/index.js";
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
const service = document.querySelector<HTMLMetaElement>(
  'meta[name="pp-service"]',
)?.content;
const profile = service === "ads" || service === "stream" ? service : "demo";
const enableLab =
  document.querySelector<HTMLMetaElement>('meta[name="pp-lab"]')?.content ===
  "true";
const operatorAvailable = profile !== "stream" || enableLab;
function current() {
  const next = destination(profile, location.hash);
  if (next.startsWith("#")) return next;
  if (!operatorAvailable) return "#unavailable";
  location.replace(next);
  return "";
}
function navigate(hash: string) {
  location.assign(destination(profile, hash));
}
const labLanguageKey = "pp-lab-language";
function labLanguage() {
  try {
    return enableLab && sessionStorage.getItem(labLanguageKey) === "en"
      ? "en"
      : "pl";
  } catch {
    return "pl";
  }
}
function App() {
  const [hash, view] = useState(current);
  const lab = hash === "#lab" || hash === "#lab-hls" || hash === "#lab-ima";
  const [language, setLanguage] = useState<"pl" | "en">(labLanguage);
  function changeLanguage(next: "pl" | "en") {
    setLanguage(next);
    try {
      sessionStorage.setItem(labLanguageKey, next);
    } catch {
      // Language switching still works when browser storage is disabled.
    }
  }
  const en = lab && language === "en";
  useEffect(() => {
    document.documentElement.lang = en ? "en" : "pl";
  }, [en]);
  const avod = hash === "#avod";
  const multi =
    hash === "#dash" ||
    hash === "#rolls" ||
    hash === "#csai" ||
    hash === "#hls" ||
    (profile === "stream" && hash === "#stream");
  const stream = hash === "#stream" || avod || multi;
  const studio = hash === "#ads";
  const vod = hash === "#vod";
  const media = hash === "#media";
  const campaigns = hash === "#campaigns";
  useEffect(() => {
    document.title = lab
      ? "PP Ads Lab"
      : vod
        ? "Katalog VOD · PP Stream"
        : media
          ? "Media · PP Stream"
          : campaigns
            ? "Kampanie · PP Ads"
            : stream
              ? "Orbita · PP Stream"
              : "Studio kampanii · PP Ads";
  }, [stream, campaigns, media, lab, vod]);
  const [title, setTitle] = useState("Orbita");
  useEffect(() => {
    if (!stream) return;
    void api("stream/film")
      .then(film)
      .then((item) => setTitle(item.title))
      .catch(() => setTitle("Orbita"));
  }, [stream]);
  const [saving, save] = useState(false);
  useEffect(() => {
    const change = () => view(current());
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
    if (studio) void load("campaign");
  }, [load, studio]);
  if (!hash) return null;
  return (
    <div
      className={lab ? "app cinema laboratory" : stream ? "app cinema" : "app"}
    >
      <header>
        <nav aria-label={en ? "View" : "Widok"}>
          <div className="brand">
            <Orbit size={30} />
            PP Solutions
          </div>
          {operatorAvailable && (
            <button
              type="button"
              aria-pressed={studio}
              onClick={() => {
                navigate("#ads");
              }}
            >
              <Radio />
              <span>PP Ads</span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={stream}
            onClick={() => {
              navigate("#stream");
            }}
          >
            <Clapperboard />
            <span>PP Stream</span>
          </button>
          <button
            type="button"
            aria-pressed={vod}
            onClick={() => navigate("#vod")}
          >
            VOD
          </button>
          {!stream && (
            <>
              {operatorAvailable && (
                <button
                  type="button"
                  aria-pressed={campaigns}
                  onClick={() => {
                    navigate("#campaigns");
                  }}
                >
                  {en ? "Campaigns" : "Kampanie"}
                </button>
              )}
              <button
                type="button"
                aria-pressed={media}
                onClick={() => {
                  navigate("#media");
                }}
              >
                Media
              </button>
            </>
          )}
          {enableLab && (
            <button
              type="button"
              aria-pressed={lab}
              onClick={() => navigate("#lab")}
            >
              PP Ads Lab
            </button>
          )}
          <span className="local">{en ? "Local demo" : "Demo lokalne"}</span>
        </nav>
      </header>
      <main>
        {hash === "#unavailable" ? (
          <p role="status">Ten profil nie udostępnia panelu PP Ads.</p>
        ) : lab ? (
          enableLab ? (
            <Lab
              lang={language}
              change={changeLanguage}
              key={hash}
              ima={hash === "#lab-ima"}
              hls={hash === "#lab-hls"}
            />
          ) : (
            <p role="status">
              {en
                ? "Lab is unavailable in this profile."
                : "Lab jest niedostępny w tym profilu."}
            </p>
          )
        ) : vod ? (
          <Vod />
        ) : media ? (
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
                      {hash === "#hls" || hash === "#csai"
                        ? "Fragment filmu · 12 s"
                        : "Animacja · 1 min 30 s"}{" "}
                      {profile === "stream" && (
                        <>
                          <a href="#csai" style={{ color: "inherit" }}>
                            CSAI HLS
                          </a>
                          {" · "}
                        </>
                      )}
                      {hash === "#dash" ? (
                        <a style={{ color: "inherit" }} href="#hls">
                          HLS
                        </a>
                      ) : (
                        <a style={{ color: "inherit" }} href="#dash">
                          MPEG-DASH
                        </a>
                      )}
                      {" · "}
                      {hash === "#dash" ? (
                        "RxPlayer"
                      ) : profile === "stream" ? (
                        <a
                          style={{ color: "inherit" }}
                          href={hash === "#hls" ? "#rolls" : "#hls"}
                        >
                          {hash === "#hls" ? "Cały film" : "Obejrzyj fragment"}
                        </a>
                      ) : (
                        <a
                          style={{ color: "inherit" }}
                          href={avod ? "#stream" : "#avod"}
                        >
                          {avod ? "Wróć do demo" : "Oglądaj z kampaniami"}
                        </a>
                      )}
                    </>
                  ) : (
                    "Orbita / PP Solutions · Reklama przed filmem"
                  )}
                </p>
              </div>
              {studio && (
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
              )}
            </div>
            {studio && <div role="status">{message}</div>}
            <div data-ready={settings ? true : undefined} className="layout">
              {settings &&
                (studio ||
                  (profile === "demo" && stream && !avod && !multi)) && (
                  <>
                    {studio && (
                      <Report
                        key={`report-${revision}`}
                        budget={settings.budget}
                      />
                    )}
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
                                Math.round(Number(f.get("budget")) * 100) *
                                10000,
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
              {hash === "#dash" ? (
                <DashPlayer />
              ) : multi && hash !== "#hls" ? (
                <Rolls key={hash} hls={hash === "#csai"} />
              ) : hash === "#hls" ? (
                <HlsPlayer />
              ) : (
                <Player
                  key={avod ? "avod" : revision}
                  spotOnly={profile === "ads"}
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
