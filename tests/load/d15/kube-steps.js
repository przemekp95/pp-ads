import cycle, { options as steps } from "./steps.js";

// Override the dial targets only. Keep the original Host and Origin.
function service(ip, port) {
  if (!/^10\.43\.\d{1,3}\.\d{1,3}$/.test(ip))
    throw Error("Expected pp-hpa ClusterIP");
  return ip + ":" + port;
}
export const options = {
  ...steps,
  hosts: {
    "127.0.0.1:4321": service(__ENV.PP_ADS_IP, 4321),
    "127.0.0.1:4322": service(__ENV.PP_STREAM_IP, 4322),
  },
};
export default cycle;
