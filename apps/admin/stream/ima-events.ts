const messages = {
  STARTED: "IMA start",
  IMPRESSION: "IMA emisja",
  FIRST_QUARTILE: "IMA 25%",
  MIDPOINT: "IMA 50%",
  THIRD_QUARTILE: "IMA 75%",
  COMPLETE: "IMA koniec",
};

type Actions = {
  request(): void;
  finish(error?: boolean): void;
  emit(label: string): void;
  started(): void;
  confirm(): (() => void) | undefined;
};

export function imaListener(
  frame: Pick<HTMLIFrameElement, "contentWindow">,
  gam: false | "linear" | "error",
  actions: Actions,
) {
  let done = false;
  let ready = false;
  let started = false;
  let impression = false;
  let completed = false;
  let complete: (() => void) | undefined;

  function progress(event: keyof typeof messages) {
    actions.emit(messages[event]);
    if (event === "STARTED" && !started) {
      started = true;
      actions.started();
    }
    if (event === "IMPRESSION") impression = true;
    if (!gam && started && impression && !complete)
      complete = actions.confirm();
    if (event === "COMPLETE" && complete && !completed) {
      completed = true;
      complete();
    }
  }

  function receive(data: string) {
    switch (data) {
      case "ready":
        if (ready) return;
        ready = true;
        return actions.request();
      case "error":
      case "error303":
      case "CONTENT_RESUME_REQUESTED":
        done = true;
        if (data === "error303") actions.emit("IMA błąd 303");
        return actions.finish(data === "error");
      case "linear":
        if (gam === "linear") actions.emit("GAM Single Inline Linear");
        return;
      default:
        if (gam !== "error" && Object.hasOwn(messages, data))
          progress(data as keyof typeof messages);
    }
  }

  return (event: Pick<MessageEvent, "source" | "origin" | "data">) => {
    if (
      done ||
      !event.source ||
      event.source !== frame.contentWindow ||
      event.origin !== "null" ||
      typeof event.data !== "string"
    )
      return;
    receive(event.data);
  };
}
