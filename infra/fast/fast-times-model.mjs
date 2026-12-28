import assert from "node:assert/strict";

function classify([r, g, b]) {
  if (r > 210 && g < 40 && b < 40) return "A";
  if (r > 210 && g > 210 && b < 40) return "B";
  if ([r, g, b].every((v) => v >= 110 && v <= 145)) return "slate";
  throw Error("unrecognized picture");
}
export function viewerTimings(trials, frames) {
  const transitions = [];
  let previous,
    media = -1,
    display = -1;
  for (const frame of frames) {
    assert.ok(
      frame.media >= media && frame.display >= display,
      "playback clock reset",
    );
    media = frame.media;
    display = frame.display;
    const source = classify(frame.rgb);
    if (!previous) assert.equal(source, "A", "unexpected initial source");
    if (previous && previous !== source)
      transitions.push({ source, media, display });
    previous = source;
  }
  assert.equal(
    transitions.length,
    trials.length,
    "missing or unexpected change",
  );
  return trials.map((trial, i) => {
    const change = transitions[i];
    assert.equal(change.source, trial.source);
    assert.ok(
      Math.abs(change.media - trial.index * 2) < 0.5,
      `wrong segment at ${change.media}`,
    );
    assert.ok(
      trial.injected <= trial.published && trial.published <= change.display,
    );
    const viewerMs = Math.ceil(change.display - trial.injected);
    const limit = trial.source === "slate" ? 15000 : 10000;
    assert.ok(viewerMs <= limit, `segment ${trial.index} took ${viewerMs} ms`);
    return { ...trial, ...change, viewerMs, limit };
  });
}
