import { t } from "./language.js";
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
  const [error, setError] = useState<[string, string]>();
  if (!id) return null;
  async function start() {
    onBusy(true);
    setReport(undefined);
    setError(undefined);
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
        setError([
          "Wprowadź token administratora.",
          "Enter an administrator token.",
        ]);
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
      setError([
        "Nie udało się potwierdzić wyniku. Ponów zlecenie dla tego samego filmu.",
        "Could not confirm the result. Retry the job for the same video.",
      ]);
    } finally {
      onBusy(false);
    }
  }
  return (
    <div>
      <h2>{t("Warianty obrazu", "Video renditions")}</h2>
      <p>
        {t(
          "Administrator może przygotować HLS i DASH z testowymi sygnałami audio. Film musi mieć co najmniej 360p.",
          "An administrator can prepare HLS and DASH with test audio tones. The video must be at least 360p.",
        )}
      </p>
      <button type="button" disabled={busy || !token.trim()} onClick={start}>
        {t("Uruchom FFmpeg", "Run FFmpeg")}
      </button>
      {error && <p role="alert">{t(...error)}</p>}
      {report && (
        <div role="status">
          <p>
            {t("Sprawdzono HLS i DASH,", "Verified HLS and DASH,")}{" "}
            {report.heights.map((h) => `${h}p`).join(", ")}.{" "}
            {t("Czas pracy", "Elapsed time")} {report.elapsedMs} ms.
          </p>
          {!report.encrypted && (
            <p>
              {t(
                "Brak szyfrowania. Publikacja chroniona jest zablokowana.",
                "Encryption is missing. Protected publishing is blocked.",
              )}
            </p>
          )}
          <details>
            <summary>
              {t("Raport zadania", "Job report")} {report.jobId}
            </summary>
            <p>{report.version}</p>
            <p>
              {t("Początki segmentów w ms —", "Segment start times in ms —")}{" "}
              {report.boundariesMs.join(", ")}
            </p>
            <p style={{ whiteSpace: "pre-wrap" }}>{report.log.join("\n")}</p>
          </details>
        </div>
      )}
    </div>
  );
}
