import { instrument } from "./timing.mjs";
if (process.env.PP_PROOF === "1" && process.env.PP_PROFILE === "local")
  instrument((line) => console.info(line));
