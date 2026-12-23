export type Fields = {
  name: string;
  publisher: string;
  placement: string;
  category: string;
  content: string;
  start: string;
  end: string;
  priority: number;
  cpm: number;
  budget: number;
  daily: number;
  pace: "even" | "fast";
  cap: number;
  url: string;
};
export type House = Fields & {
  id: string;
  version: number;
  status: "draft" | "approved" | "running" | "paused" | "ended";
  author: string;
  actor: string;
  updated: string;
  spot: string | null;
};
