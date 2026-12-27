import React from "react";
import { createRoot } from "react-dom/client";
import { useHistory } from "../apps/admin/stream/history.js";

function Player() {
  const [video, setVideo] = React.useState<HTMLVideoElement | null>(null);
  const remove = useHistory(video, "synthetic");
  return (
    <>
      <video muted controls ref={setVideo} src={source} />
      <button type="button" onClick={() => void remove()}>
        Usuń
      </button>
    </>
  );
}
let source: string;
void fetch("/film.webm")
  .then((r) => r.blob())
  .then((movie) => {
    source = URL.createObjectURL(movie);
    createRoot(document.body).render(<Player />);
  });
