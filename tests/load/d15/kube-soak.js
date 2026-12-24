import cycle, { options as base } from "./endurance.js";
import { options as steps } from "./kube-steps.js";

if (__ENV.PP_WINDOW !== "60s") throw Error("Expected 60s");
export const options = { ...base, hosts: steps.hosts };
export default cycle;
