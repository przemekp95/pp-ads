import { Claims } from "../apps/api/c1/claims.ts";
import { companyFixture } from "../apps/api/c1/company.ts";
process.once("message", ({ payment, options, request, confirmId }) => {
  const a = companyFixture();
  const claims = new Claims(a.directory, payment, Date.now, options);
  if (confirmId) {
    claims.confirm(a.operator, confirmId, "succeeded");
    // Process ends without closing SQLite or sending the application ACK.
    process.exit(0);
  }
  process.once("message", () => {
    try {
      claims.refund(a.finance, request);
    } catch (error) {
      if (error.message !== "Claim refused") throw error;
      process.exitCode = 2;
    }
    claims.close();
    process.disconnect();
  });
  process.send("ready");
});
