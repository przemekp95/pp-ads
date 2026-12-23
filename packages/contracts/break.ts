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
};
export type Result =
  | { fill: false }
  | { fill: true; campaign: string; spot: string; version: number };
export type Outcome = { result: Result; reason: string };
export type Signed = { context: BreakContext; signature: string };
