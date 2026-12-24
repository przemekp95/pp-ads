import cycle, { options as base } from "./endurance.js";
import { options as steps } from "./kube-steps.js";

if (__ENV.PP_WINDOW !== "2h") throw Error("Expected 2h");
export const options = { ...base, hosts: steps.hosts };
export default cycle;
