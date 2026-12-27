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

export function MediaPanel() {
  const [token, setToken] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Receipt>();
  const disabled = !token.trim() || busy;
  function clear() {
    setMessage("");
    setError("");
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
          setError("Wybierz niepusty plik WebM do 16 MiB.");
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
        setError("Brak uprawnień. Sprawdź token i dostęp do tej operacji.");
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (typeof action === "boolean") {
        if (result.enabled !== action) throw Error();
        setMessage(
          action
            ? "Operator może przesyłać filmy."
            : "Odebrano dostęp operatorowi.",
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
            ? "Przyjęto film."
            : "Film trafił do kwarantanny.",
        );
      }
    } catch {
      setError(
        typeof action === "boolean"
          ? "Nie udało się potwierdzić zmiany roli."
          : "Nie udało się potwierdzić odbioru. Prześlij ten sam plik ponownie, aby odzyskać potwierdzenie.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="media-panel">
      <div className="top">
        <div>
          <h1>Biblioteka mediów</h1>
          <p>Przesyłaj wyłącznie syntetyczne materiały testowe.</p>
        </div>
      </div>
      <section>
        <label>
          Token lokalny
          <input
            type="password"
            autoComplete="off"
            disabled={busy}
            value={token}
            onChange={(event) => {
              setMessage("");
              setError("");
              setToken(event.target.value);
            }}
          />
        </label>
        <p>
          Wklej token administratora lub operatora. Opuszczenie panelu usuwa
          token z pamięci.
        </p>
        <h2>
          <Upload aria-hidden="true" />
          Nowy film
        </h2>
        <label>
          Plik WebM do 16 MiB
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
          Prześlij film
        </button>
        <h2>Dostęp operatora</h2>
        <p>
          Tylko administrator może zmienić uprawnienia do przesyłania filmów.
        </p>
        <div className="media-actions">
          <button type="button" disabled={disabled} onClick={() => send(true)}>
            Nadaj dostęp
          </button>
          <button type="button" disabled={disabled} onClick={() => send(false)}>
            Odbierz dostęp
          </button>
        </div>
        <div role="status">
          {busy ? "Oczekiwanie na potwierdzenie…" : message}
        </div>
        {error && <div role="alert">{error}</div>}
        {receipt && (
          <dl>
            <dt>Identyfikator</dt>
            <dd>{receipt.id}</dd>
            <dt>SHA-256</dt>
            <dd>{receipt.sha256}</dd>
            {receipt.durationMs != null && (
              <>
                <dt>Czas trwania</dt>
                <dd>{receipt.durationMs} ms</dd>
              </>
            )}
            {receipt.status === "quarantine" && receipt.reason && (
              <>
                <dt>Powód kwarantanny</dt>
                <dd>{receipt.reason}</dd>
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
