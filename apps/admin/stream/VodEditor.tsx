import { t } from "./language.js";
import { useState } from "react";

type Props = { token: string; sourceId?: string; digest?: string };
export function VodEditor({ token, sourceId, digest }: Props) {
  const [title, setTitle] = useState("");
  const [name, setName] = useState("");
  const [series, setSeries] = useState("");
  const [number, setNumber] = useState(1);
  const [base, setBase] = useState(0);
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [until, setUntil] = useState("");
  const [message, setMessage] = useState<[string, string]>();
  const [busy, setBusy] = useState(false);
  const ref = { title, version: base + 1 };
  const scope = { territory: "PL", device: "web", mode: "vod", avod: true };
  async function send(path: string, body: unknown) {
    const r = await fetch("/api/v1/" + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw Error();
    return r.json();
  }
  async function run(action: string) {
    setBusy(true);
    setMessage(undefined);
    try {
      if (action === "draft") {
        const root = "pp/" + title + "/";
        const artwork = {
          origin: "synthetic",
          id: root + "cover",
          sha256: (await send("vod/cover", {})).sha256,
        };
        const source = {
          origin: "synthetic",
          id: root + "master",
          sha256: digest,
        };
        const rights = { id: root + "eme", territory: "PL", from, until };
        await send("media/draft", {
          ...scope,
          title,
          base,
          sourceId,
          data: {
            name,
            episode: series ? { series: "pp/" + series, number } : undefined,
            source,
            artwork,
            rights,
            tracks: [],
            bundle: {
              id: root + "bundle",
              rights: rights.id,
              files: [source.id, artwork.id],
            },
          },
        });
        setMessage([
          `Zapisano szkic wersji ${ref.version}.`,
          `Saved draft version ${ref.version}.`,
        ]);
      } else if (action === "review") {
        await send("media/review", { ...ref, approve: true });
        setMessage([
          `Zatwierdzono wersję ${ref.version}.`,
          `Approved version ${ref.version}.`,
        ]);
      } else if (action === "publish") {
        await send("media/publish", { ...ref, ...scope });
        setMessage([
          `Opublikowano wersję ${ref.version}.`,
          `Published version ${ref.version}.`,
        ]);
      } else {
        const { key, version } = await send("media/current", { title });
        if (version !== ref.version) throw Error();
        await send("media/withdraw", { ...ref, key });
        setMessage([
          `Wycofano wersję ${ref.version}.`,
          `Withdrew version ${ref.version}.`,
        ]);
      }
    } catch {
      setMessage([
        "Nie potwierdzono operacji. Sprawdź rolę, wersję, prawa i stan kodowania.",
        "Could not confirm the action. Check your role, version, rights and encoding status.",
      ]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      <legend>
        {t(
          "Publikacja VOD · DASH Clear Key",
          "VOD publishing · DASH Clear Key",
        )}
      </legend>
      <p>
        {t(
          "Tylko syntetyczne filmy testowe, Polska, przeglądarka, AVOD. Po kodowaniu użyj kolejno tokenów redaktora, technika, osoby sprawdzającej prawa i administratora.",
          "Synthetic test videos only. Browser AVOD in Poland. After encoding, use the editor, technical reviewer, rights reviewer and administrator tokens in that order.",
        )}
      </p>
      <label>
        {t("Identyfikator filmu", "Video ID")}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={64}
        />
      </label>
      <label>
        {t(
          "Wersja bazowa (0 dla nowego filmu)",
          "Base version (0 for a new video)",
        )}
        <input
          type="number"
          min={0}
          value={base}
          onChange={(e) => setBase(e.target.valueAsNumber)}
        />
      </label>
      <label>
        {t("Nazwa filmu", "Video title")}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
        />
      </label>
      <label>
        {t("Identyfikator serii (opcjonalnie)", "Series ID (optional)")}
        <input
          value={series}
          onChange={(e) => setSeries(e.target.value)}
          maxLength={64}
        />
      </label>
      {series && (
        <label>
          {t("Numer odcinka", "Episode number")}
          <input
            type="number"
            min={1}
            value={number}
            onChange={(e) => setNumber(e.target.valueAsNumber)}
          />
        </label>
      )}
      <label>
        {t("Prawa od (UTC)", "Rights start (UTC)")}
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </label>
      <label>
        {t("Prawa do (UTC, bez tego dnia)", "Rights end (UTC, exclusive)")}
        <input
          type="date"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
        />
      </label>
      <p>
        {t(
          `Zapisz szkic jako redaktor. Zatwierdź wersję ${ref.version} osobno każdą z trzech ról. Administrator może opublikować lub wycofać wskazaną wersję.`,
          `Save the draft as an editor. Approve version ${ref.version} separately in each of the three roles. An administrator can publish or withdraw this version.`,
        )}
      </p>
      <div className="media-actions">
        <button
          type="button"
          disabled={!sourceId || !digest || !name || !title || !until}
          onClick={() => run("draft")}
        >
          {t("Zapisz szkic VOD", "Save VOD draft")}
        </button>
        <button type="button" onClick={() => run("review")}>
          {t("Zatwierdź wersję", "Approve version")}
        </button>
        <button type="button" onClick={() => run("publish")}>
          {t("Opublikuj VOD", "Publish VOD")}
        </button>
        <button type="button" onClick={() => run("withdraw")}>
          {t("Wycofaj VOD", "Withdraw VOD")}
        </button>
      </div>
      <p role="status">{message && t(...message)}</p>
    </fieldset>
  );
}
