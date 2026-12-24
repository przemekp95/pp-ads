import db from "oracledb";
import { localOracle } from "../dist/packages/contracts/local-oracle.js";
import { forecast } from "../dist/apps/api/ads/reservations.js";
const id = process.argv[2];
if (!id || process.env.PP_PROFILE !== "local")
  throw Error("Local profile and campaign id required");
const c = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: localOracle(process.env.PP_DB_CONNECT),
});
try {
  const report = await forecast(c, id);
  console.log(JSON.stringify(report));
  if (report.underdelivery)
    console.warn("ALERT • prognozowane niedostarczenie");
} finally {
  await c.close();
}
