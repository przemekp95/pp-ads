import { t } from "./language.js";
import { VodEditor } from "./stream/index.js";
import { AbrPanel } from "./AbrPanel.js";
import { useState } from "react";
import { Upload } from "lucide-react";
import "./media.css";

type Receipt = {
  id: string;
  sha256: string;
  status: "accepted" | "quarantine";
  reason?: string;
  durationMs?: number;
};

function quarantineReason(reason: string) {
  switch (reason) {
    case "INVALID_MEDIA":
      return t("Nieprawidłowy plik wideo", "Invalid video file");
    case "PROBE_UNAVAILABLE":
      return t("Analiza pliku jest niedostępna", "File analysis unavailable");
    case "CHECKSUM":
      return t("Niezgodna suma kontrolna", "Checksum mismatch");
    default:
      return t("Nieznany powód", "Unknown reason");
  }
}

export function MediaPanel() {
  const [token, setToken] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<[string, string]>();
  const [error, setError] = useState<[string, string]>();
  const [receipt, setReceipt] = useState<Receipt>();
  const disabled = !token.trim() || busy;
  function clear() {
    setMessage(undefined);
    setError(undefined);
    setReceipt(undefined);
  }
  async function send(action: boolean | File) {
    clear();
    setBusy(true);
    try {
      const headers = new Headers({ Authorization: `Bearer ${token.trim()}` });
      let body: string | File;
      let hash = "";
      if (typeof action === "boolean") {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify({ enabled: action });
      } else {
        if (
          !action.size ||
          action.size > 16 * 1024 * 1024 ||
          !/\.webm$/i.test(action.name)
        ) {
          setError([
            "Wybierz niepusty plik WebM do 16 MiB.",
            "Choose a nonempty WebM file up to 16 MiB.",
          ]);
          return;
        }
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await action.arrayBuffer(),
        );
        hash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        headers.set("Content-Type", "video/webm");
        headers.set("x-content-sha256", hash);
        body = action;
      }
      const response = await fetch(
        typeof action === "boolean"
          ? "/api/v1/media/role"
          : "/api/v1/media/ingest",
        {
          method: "POST",
          headers,
          body,
          redirect: "error",
          signal: AbortSignal.timeout(60000),
        },
      );
      if (response.status === 403 || response.status === 401) {
        setError([
          "Brak uprawnień. Sprawdź token i dostęp do tej operacji.",
          "Access denied. Check your token and permissions for this action.",
        ]);
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (typeof action === "boolean") {
        if (result.enabled !== action) throw Error();
        setMessage(
          action
            ? [
                "Operator może przesyłać filmy.",
                "The operator can now upload videos.",
              ]
            : ["Odebrano dostęp operatorowi.", "Operator access revoked."],
        );
      } else {
        if (
          result.sha256 !== hash ||
          !result.id ||
          !["accepted", "quarantine"].includes(result.status)
        )
          throw Error();
        setReceipt(result);
        setMessage(
          result.status === "accepted"
            ? ["Przyjęto film.", "Video accepted."]
            : ["Film trafił do kwarantanny.", "Video quarantined."],
        );
      }
    } catch {
      setError(
        typeof action === "boolean"
          ? [
              "Nie udało się potwierdzić zmiany roli.",
              "Could not confirm the role change.",
            ]
          : [
              "Nie udało się potwierdzić odbioru. Prześlij ten sam plik ponownie, aby odzyskać potwierdzenie.",
              "Could not confirm the upload. Upload the same file again to retrieve the receipt.",
            ],
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="media-panel">
      <div className="top">
        <div>
          <h1>{t("Biblioteka mediów", "Media library")}</h1>
          <p>
            {t(
              "Przesyłaj wyłącznie syntetyczne materiały testowe.",
              "Upload synthetic test media only.",
            )}
          </p>
        </div>
      </div>
      <section>
        <label>
          {t("Token lokalny", "Local token")}
          <input
            type="password"
            autoComplete="off"
            disabled={busy}
            value={token}
            onChange={(event) => {
              setMessage(undefined);
              setError(undefined);
              setToken(event.target.value);
            }}
          />
        </label>
        <p>
          {t(
            "Wklej token administratora lub operatora. Opuszczenie panelu usuwa token z pamięci.",
            "Paste an administrator or operator token. Leaving this panel clears the token from memory.",
          )}
        </p>
        <h2>
          <Upload aria-hidden="true" />
          {t("Nowy film", "New video")}
        </h2>
        <label>
          {t("Plik WebM do 16 MiB", "WebM file up to 16 MiB")}
          <input
            type="file"
            accept=".webm,video/webm"
            disabled={busy}
            onChange={(event) => {
              clear();
              setFile(event.target.files?.[0]);
            }}
          />
        </label>
        <button
          type="button"
          className="primary"
          disabled={disabled || !file}
          onClick={() => file && send(file)}
        >
          {t("Prześlij film", "Upload video")}
        </button>
        <h2>{t("Dostęp operatora", "Operator access")}</h2>
        <p>
          {t(
            "Tylko administrator może zmienić uprawnienia do przesyłania filmów.",
            "Only an administrator can change video upload permissions.",
          )}
        </p>
        <div className="media-actions">
          <button type="button" disabled={disabled} onClick={() => send(true)}>
            {t("Nadaj dostęp", "Grant access")}
          </button>
          <button type="button" disabled={disabled} onClick={() => send(false)}>
            {t("Odbierz dostęp", "Revoke access")}
          </button>
        </div>
        <div role="status">
          {busy
            ? t("Oczekiwanie na potwierdzenie…", "Waiting for confirmation…")
            : message && t(...message)}
        </div>
        {error && <div role="alert">{t(...error)}</div>}
        {receipt && (
          <dl>
            <dt>{t("Identyfikator", "ID")}</dt>
            <dd>{receipt.id}</dd>
            <dt>SHA-256</dt>
            <dd>{receipt.sha256}</dd>
            {receipt.durationMs != null && (
              <>
                <dt>{t("Czas trwania", "Duration")}</dt>
                <dd>{receipt.durationMs} ms</dd>
              </>
            )}
            {receipt.status === "quarantine" && receipt.reason && (
              <>
                <dt>{t("Powód kwarantanny", "Quarantine reason")}</dt>
                <dd>
                  {quarantineReason(receipt.reason)} ({receipt.reason})
                </dd>
              </>
            )}
          </dl>
        )}
        <AbrPanel
          key={receipt?.id}
          token={token}
          busy={busy}
          id={receipt?.status === "accepted" ? receipt.id : undefined}
          onBusy={setBusy}
        />
      </section>
      <VodEditor
        token={token}
        sourceId={receipt?.status === "accepted" ? receipt.id : undefined}
        digest={receipt?.status === "accepted" ? receipt.sha256 : undefined}
      />
    </div>
  );
}
