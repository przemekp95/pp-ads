export function draft() {
  const file = { origin: "synthetic", sha256: "a".repeat(64) };
  return {
    name: "Orbita",
    episode: { series: "pp/kosmos", number: 1 },
    source: { ...file, id: "pp/film/master" },
    artwork: { ...file, id: "pp/film/cover" },
    tracks: ["audio", "subtitle"].map((kind) => ({
      ...file,
      id: `pp/film/${kind}`,
      kind,
      language: "pl",
      source: "pp/film/master",
    })),
    rights: {
      id: "pp/film/license",
      territory: "PL",
      from: "2030-01-01",
      until: "2031-01-01",
    },
    bundle: {
      id: "pp/film/p1",
      files: [
        "pp/film/master",
        "pp/film/cover",
        "pp/film/audio",
        "pp/film/subtitle",
      ],
      rights: "pp/film/license",
    },
  };
}
