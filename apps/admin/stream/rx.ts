import Rx from "rx-player";

// Node16 types expose a CommonJS namespace. Vite resolves the browser default.
export const RxPlayer = typeof Rx === "function" ? Rx : Rx.default;
