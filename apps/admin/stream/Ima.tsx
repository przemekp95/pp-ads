import { useEffect, useRef, useState } from "react";
import { type Signed, isFill } from "../../../packages/contracts/break.js";
import { emit, post, settle, confirmSpot } from "./Playback.js";

const messages = {
  STARTED: "IMA start",
  IMPRESSION: "IMA emisja",
  FIRST_QUARTILE: "IMA 25%",
  MIDPOINT: "IMA 50%",
  THIRD_QUARTILE: "IMA 75%",
  COMPLETE: "IMA koniec",
};
export function Ima({ en, xml }: { en: boolean; xml?: string }) {
  const host = useRef<HTMLDivElement>(null),
    movie = useRef<HTMLVideoElement>(null);
  const cancel = useRef<() => void>(() => {});
  const [active, setActive] = useState(false);
  useEffect(() => () => cancel.current(), []);
  function start(gam: false | "linear" | "error") {
    const film = movie.current,
      slot = host.current;
    if (!film || !slot || active) return;
    cancel.current();
    film.pause();
    film.currentTime = 0;
    window.dispatchEvent(new Event("pp:session-start"));
    setActive(true);
    const frame = document.createElement("iframe");
    frame.sandbox.add("allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.title = "Google IMA";
    frame.allow = "autoplay";
    frame.src = "/ima.html";
    const controller = new AbortController();
    const signal = controller.signal;
    let complete: (() => Promise<void>) | undefined;
    let reserved: Signed | undefined,
      done = false,
      ready = false,
      started = false,
      impression = false;
    const report = () => !signal.aborted;
    let timer = window.setTimeout(() => finish(true), 10000);
    function close() {
      clearTimeout(timer);
      window.removeEventListener("message", listen);
      frame.remove();
      if (reserved) void settle(reserved, false, false, "pre-roll", report);
      reserved = undefined;
    }
    cancel.current = () => {
      controller.abort();
      close();
    };
    function finish(error = false) {
      if (done || signal.aborted) return;
      done = true;
      if (error) emit("pre-roll", "Reklama niedostępna");
      close();
      setActive(false);
      void film?.play().catch(() => {});
    }
    async function request() {
      if (gam) {
        frame.contentWindow?.postMessage({ gam, lang: en ? "en" : "pl" }, "*");
        return;
      }
      if (!xml?.includes("<MediaFile ") || xml.split("[redacted]").length !== 4)
        throw Error();
      const signed: Signed = await (
        await post(
          "stream/break",
          { vp9: true, placement: "pre-roll", session: crypto.randomUUID() },
          signal,
        )
      ).json();
      const response = await post("decisions", signed, signal);
      if (!isFill(await response.json())) {
        emit("pre-roll", "Brak reklamy");
        return finish();
      }
      if (done || signal.aborted)
        return void settle(signed, false, false, "pre-roll", report);
      reserved = signed;
      emit("pre-roll", "Rezerwacja", response);
      const spot = await (await post("decisions/media", signed, signal)).blob();
      const reference = await fetch("/api/lab/synthetic", { signal });
      const bytes = new Uint8Array(await spot.arrayBuffer());
      const expected = new Uint8Array(await reference.arrayBuffer());
      if (
        !reference.ok ||
        !bytes.length ||
        bytes.length !== expected.length ||
        bytes.some((b, i) => expected[i] !== b)
      )
        throw Error();
      if (!done && !signal.aborted)
        frame.contentWindow?.postMessage(
          { xml, spot, lang: en ? "en" : "pl" },
          "*",
        );
    }
    function listen(e: MessageEvent) {
      if (
        done ||
        e.source !== frame.contentWindow ||
        e.origin !== "null" ||
        typeof e.data !== "string"
      )
        return;
      if (e.data === "ready" && !ready) {
        ready = true;
        void request().catch(() => finish(true));
      } else if (e.data === "error") finish(true);
      else if (e.data === "error303") {
        emit("pre-roll", "IMA błąd 303");
        finish();
      } else if (e.data === "CONTENT_RESUME_REQUESTED") finish();
      else if (gam === "linear" && e.data === "linear")
        emit("pre-roll", "GAM Single Inline Linear");
      else if (gam !== "error" && Object.hasOwn(messages, e.data)) {
        emit("pre-roll", messages[e.data as keyof typeof messages]);
        if (e.data === "STARTED" && !started) {
          started = true;
          clearTimeout(timer);
          timer = window.setTimeout(() => finish(true), 16000);
        }
        if (e.data === "IMPRESSION") impression = true;
        if (started && impression && reserved) {
          const signed = reserved;
          reserved = undefined;
          complete = confirmSpot(signed, false, "pre-roll", report);
        }
        if (e.data === "COMPLETE") void complete?.();
      }
    }
    window.addEventListener("message", listen);
    slot.append(frame);
  }
  return (
    <section className="ima">
      <div>
        <video
          muted
          playsInline
          controls={!active}
          poster="/media/cover.jpg"
          src="/media/film.webm"
          ref={movie}
        />
        <div ref={host} />
      </div>
      <p>
        {en
          ? "Online test · Starting contacts Google. Use a clean browser. PP synthetic spot or Google test tag only."
          : "Test online · Start łączy z Google. Użyj czystej przeglądarki. Tylko syntetyczny spot PP lub tag testowy Google."}
      </p>
      <button
        type="button"
        disabled={active || !xml}
        onClick={() => start(false)}
      >
        PP Ads VAST
      </button>{" "}
      <button type="button" disabled={active} onClick={() => start("linear")}>
        GAM · Single Inline Linear
      </button>{" "}
      <button type="button" disabled={active} onClick={() => start("error")}>
        {en ? "GAM · test redirect error" : "GAM · test błędu przekierowania"}
      </button>
    </section>
  );
}
