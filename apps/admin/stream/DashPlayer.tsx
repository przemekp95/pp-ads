import { useEffect, useRef, useState } from "react";

export function DashPlayer() {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const videoElement = ref.current;
    if (!videoElement) return;
    let active = true;
    let dispose: (() => void) | undefined;
    function error() {
      if (active) fail(true);
    }
    void import("./rx.js")
      .then(({ RxPlayer }) => {
        if (!active) return;
        const player = new RxPlayer({ videoElement });
        dispose = () => player.dispose();
        player.addEventListener("error", error);
        player.loadVideo({
          url: new URL("/media/dash/film.mpd", location.origin).href,
          transport: "dash",
        });
      })
      .catch(error);
    return () => {
      active = false;
      dispose?.();
    };
  }, []);
  return failed ? (
    <p role="alert">
      Nie można odtworzyć MPEG-DASH. <a href="#hls">Wybierz HLS</a>
    </p>
  ) : (
    <video
      aria-label="Orbita · MPEG-DASH"
      muted
      controls
      playsInline
      ref={ref}
      poster="/media/cover.jpg"
    />
  );
}
