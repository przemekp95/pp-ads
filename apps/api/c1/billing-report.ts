import type db from "oracledb";
import type { CompanyDirectory, Session } from "./company.js";
import type { Quotes } from "./quotes.js";
import { scope } from "./resources.js";
import { Settlement } from "./settlement.js";

// Synthetic finance adapter. Use a dedicated settlement connection.
export class BillingReport {
  constructor(
    private readonly directory: CompanyDirectory,
    private readonly quotes: Quotes,
    private readonly connection: db.Connection,
  ) {}
  async download(actor: Session, orderId: string) {
    const tenant = scope(this.directory, actor, "finance");
    const order = this.quotes.order(actor, orderId);
    const { quote } = order;
    if (
      order.id !== orderId ||
      order.tenant !== tenant ||
      quote.tenant !== tenant
    )
      throw Error("Billing report unavailable");
    const row = await new Settlement(this.connection, {
      tenant,
      orderId,
    }).summary();
    if (
      scope(this.directory, actor, "finance") !== tenant ||
      row.tenant !== tenant ||
      row.orderId !== orderId ||
      row.net !== quote.net ||
      row.tax !== quote.tax ||
      row.taxBps !== quote.taxBps ||
      row.cpm !== quote.cpm
    )
      throw Error("Billing report unavailable");
    return {
      orderId,
      closed: row.closed,
      net: row.net,
      tax: row.tax,
      cpm: row.cpm,
      usedNet: row.usedNet,
      usedTax: row.usedTax,
      refundNet: row.refundNet,
      refundTax: row.refundTax,
      refundGross: row.refundGross,
    };
  }
}
