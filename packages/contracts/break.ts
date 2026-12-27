export type BreakContext = {
  publisher: string;
  session: string;
  content: string;
  category: string;
  placement: string;
  occurrence: string;
  maxSeconds: number;
  codecs: string[];
  scope: "session" | "none";
  rights: boolean;
  expires: number;
  evidence?: "csai" | "ssai";
  ssaiStart?: number;
  ssaiOffset?: number;
};
export type Result =
  | { fill: false }
  | { fill: true; campaign: string; spot: string; version: number };
export type Outcome = { result: Result; reason: string };
export type Signed = { context: BreakContext; signature: string };

export function isFill(
  value: unknown,
): value is Extract<Result, { fill: true }> {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<Extract<Result, { fill: true }>>;
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return (
    result.fill === true &&
    typeof result.campaign === "string" &&
    uuid.test(result.campaign) &&
    typeof result.spot === "string" &&
    uuid.test(result.spot) &&
    Number.isSafeInteger(result.version) &&
    (result.version ?? 0) > 0
  );
}
