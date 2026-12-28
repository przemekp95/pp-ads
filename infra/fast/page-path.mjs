// Keep API paths, download URLs and cue parameters byte-for-byte unchanged.
export function pagePath({ method, url }) {
  if (method !== "GET") return url;
  return url.replace(
    /^(\/(?:broadcast|control|schedule)?)\?lang=(?:en|pl)$/,
    "$1",
  );
}
