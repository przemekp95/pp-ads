import { useState } from "react";
type Job = {
  jobId: string;
  heights: number[];
  elapsedMs: number;
  version: string;
  boundariesMs: number[];
  log: string[];
  encrypted: boolean;
};
type Props = {
  token: string;
  busy: boolean;
  id?: string;
  onBusy: (busy: boolean) => void;
};
export function AbrPanel({ token, busy, id, onBusy }: Props) {
  const [report, setReport] = useState<Job>();
  const [error, setError] = useState("");
  if (!id) return null;
  async function start() {
    onBusy(true);
    setReport(undefined);
    setError("");
    try {
      const response = await fetch("/api/v1/media/abr", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token.trim()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ id }),
        redirect: "error",
        signal: AbortSignal.timeout(300000),
      });
      if ([401, 403].includes(response.status)) {
        setError("Wprowadź token administratora.");
        return;
      }
      if (!response.ok) throw Error();
      const job = await response.json();
      if (
        !job.jobId ||
        !job.heights?.length ||
        !job.boundariesMs?.length ||
        !Array.isArray(job.log)
      )
        throw Error();
      setReport(job);
    } catch {
      setError(
        "Nie udało się potwierdzić wyniku. Ponów zlecenie dla tego samego filmu.",
      );
    } finally {
      onBusy(false);
    }
  }
  return (
    <div>
      <h2>Warianty obrazu</h2>
      <p>
        Administrator może przygotować HLS i DASH z testowymi sygnałami audio.
        Film musi mieć co najmniej 360p.
      </p>
      <button type="button" disabled={busy || !token.trim()} onClick={start}>
        Uruchom FFmpeg
      </button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <div role="status">
          <p>
            Sprawdzono HLS i DASH,{" "}
            {report.heights.map((h) => `${h}p`).join(", ")}. Czas pracy{" "}
            {report.elapsedMs} ms.
          </p>
          {!report.encrypted && (
            <p>Brak szyfrowania. Publikacja chroniona jest zablokowana.</p>
          )}
          <details>
            <summary>Raport zadania {report.jobId}</summary>
            <p>{report.version}</p>
            <p>Początki segmentów w ms — {report.boundariesMs.join(", ")}</p>
            <p style={{ whiteSpace: "pre-wrap" }}>{report.log.join("\n")}</p>
          </details>
        </div>
      )}
    </div>
  );
}
