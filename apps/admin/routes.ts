export type Profile = "demo" | "ads" | "stream";
const operator = ["#ads", "#campaigns"];
const playback = [
  "#stream",
  "#media",
  "#vod",
  "#avod",
  "#rolls",
  "#hls",
  "#dash",
  "#lab",
  "#lab-hls",
  "#lab-ima",
];
export function destination(profile: Profile, hash: string) {
  const owner = operator.includes(hash)
    ? "ads"
    : playback.includes(hash)
      ? "stream"
      : null;
  if (!owner) return profile === "stream" ? "#stream" : "#ads";
  if (profile === "demo" || profile === owner) return hash;
  return (
    (owner === "ads" ? "http://127.0.0.1:4321/" : "http://127.0.0.1:4322/") +
    hash
  );
}
