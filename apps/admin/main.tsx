import { t, languageFor, localLink } from "./language.js";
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
  if (r.status === 400) throw Error("INVALID");
  if (!r.ok) throw Error("REQUEST");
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
const languageKey = "pp-lab-language";
function initialLanguage() {
  let stored = null;
  try {
    stored = sessionStorage.getItem(languageKey);
  } catch {
    /* Storage is optional. */
  }
  return languageFor(location.search, stored);
}
function applyLanguage(next: "pl" | "en") {
  document.documentElement.lang = next;
  try {
    sessionStorage.setItem(languageKey, next);
  } catch {
    /* The current page still uses the selected language. */
  }
}
const initial = initialLanguage();
applyLanguage(initial);
let switched = false;
function destinationFor(hash: string) {
  const target = destination(profile, hash);
  return !switched &&
    initial === "pl" &&
    document.documentElement.lang === "pl" &&
    !location.search.includes("lang=")
    ? target
    : localLink(target, document.documentElement.lang === "en" ? "en" : "pl");
}
function current() {
  const next = destinationFor(location.hash);
  if (next.startsWith("#")) return next;
  if (!operatorAvailable) return "#unavailable";
  location.replace(next);
  return "";
}
function navigate(hash: string) {
  location.assign(destinationFor(hash));
}
function App() {
  const [hash, view] = useState(current);
  const lab = hash === "#lab" || hash === "#lab-hls" || hash === "#lab-ima";
  const [language, setLanguage] = useState(initial);
  function changeLanguage(next: "pl" | "en") {
    switched = true;
    applyLanguage(next);
    const url = new URL(location.href);
    if (url.searchParams.has("lang")) {
      url.searchParams.set("lang", next);
      history.replaceState(history.state, "", url);
    }
    setLanguage(next);
  }
  const en = language === "en";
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
        ? en
          ? "VOD catalog · PP Stream"
          : "Katalog VOD · PP Stream"
        : media
          ? "Media · PP Stream"
          : campaigns
            ? en
              ? "Campaigns · PP Ads"
              : "Kampanie · PP Ads"
            : stream
              ? "Orbita · PP Stream"
              : en
                ? "Campaign studio · PP Ads"
                : "Studio kampanii · PP Ads";
  }, [stream, campaigns, media, lab, vod, en]);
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
  const [status, msg] = useState<
    "saved" | "reset" | "invalid" | "error" | "idle"
  >("idle");
  const message = {
    idle: "",
    saved: t("Zapisano w Oracle", "Saved in Oracle"),
    reset: t("Przywrócono ustawienia", "Settings restored"),
    invalid: t(
      "Sprawdź kwoty. Po rozpoczęciu emisji zmiana warunków wymaga resetu demo.",
      "Check the amounts. Reset the demo to change settings once delivery starts.",
    ),
    error: t(
      "Nie udało się wykonać operacji. Sprawdź ustawienia i połączenie.",
      "Operation failed. Check your settings and connection.",
    ),
  }[status];
  const [confirm, ask] = useState(false);
  const [revision, bump] = useState(0);
  const load = useCallback(async (path: string, data?: unknown) => {
    save(true);
    try {
      set(campaign(await api(path, data)));
      if (path === "reset") bump((n) => n + 1);
      msg(path === "reset" ? "reset" : data === undefined ? "idle" : "saved");
      ask(false);
    } catch (e) {
      msg(e instanceof Error && e.message === "INVALID" ? "invalid" : "error");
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
          {(!lab || !enableLab) && (
            <button
              className="locale-toggle"
              type="button"
              aria-label={en ? "Polski" : "English"}
              onClick={() => changeLanguage(en ? "pl" : "en")}
            >
              {en ? "PL" : "EN"}
            </button>
          )}
          <span className="local">{en ? "Local demo" : "Demo lokalne"}</span>
        </nav>
      </header>
      <main>
        {hash === "#unavailable" ? (
          <p role="status">
            {t(
              "Ten profil nie udostępnia panelu PP Ads.",
              "PP Ads is unavailable in this profile.",
            )}
          </p>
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
                <h1>
                  {stream ? title : t("Studio kampanii", "Campaign studio")}
                </h1>
                <p>
                  {stream ? (
                    <>
                      {hash === "#hls" || hash === "#csai"
                        ? t("Fragment filmu · 12 s", "Film excerpt · 12 s")
                        : t(
                            "Animacja · 1 min 30 s",
                            "Animation · 1 min 30 s",
                          )}{" "}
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
                          {hash === "#hls"
                            ? t("Cały film", "Full film")
                            : t("Obejrzyj fragment", "Watch excerpt")}
                        </a>
                      ) : (
                        <a
                          style={{ color: "inherit" }}
                          href={avod ? "#stream" : "#avod"}
                        >
                          {avod
                            ? t("Wróć do demo", "Back to demo")
                            : t("Oglądaj z kampaniami", "Watch with ads")}
                        </a>
                      )}
                    </>
                  ) : (
                    t(
                      "Orbita / PP Solutions · Reklama przed filmem",
                      "Orbita / PP Solutions · Pre-roll ad",
                    )
                  )}
                </p>
              </div>
              {studio && (
                <div className="reset">
                  {confirm ? (
                    <div>
                      <button type="button" onClick={() => ask(false)}>
                        {t("Anuluj", "Cancel")}
                      </button>{" "}
                      <button type="button" onClick={() => load("reset", {})}>
                        {t("Wyczyść dane", "Clear data")}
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
                        {t("Warunki emisji", "Delivery settings")}
                      </h2>
                      <form
                        key={revision}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          void load("campaign", {
                            budget:
                              Math.round(Number(f.get("budget")) * 100) * 10000,
                            cpm: Math.round(Number(f.get("cpm")) * 100),
                            cap: Number(f.get("cap")),
                          });
                        }}
                      >
                        <label>
                          {t("Budżet (zł)", "Budget (PLN)")}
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
                          {t("CPM (zł)", "CPM (PLN)")}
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
                          {t("Limit na sesję", "Session cap")}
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
                          {t("Zapisz kampanię", "Save campaign")}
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
