import { randomBytes } from "node:crypto";
import { once } from "node:events";
import express, { type ErrorRequestHandler } from "express";
import type { Checkout } from "./checkout.js";
import type { Session } from "./company.js";
import { InvalidPayment, type PaymentInbox } from "./payment-inbox.js";
import { paymentId } from "./payment-types.js";

// Standalone local C2 fixture. No live endpoint, browser cookies or public login.
export async function listenSyntheticPayments(
  checkout: Checkout,
  inbox: PaymentInbox,
) {
  const app = express();
  const sessions = new Map<string, Session>();
  app.disable("x-powered-by");
  app.enable("strict routing");
  app.enable("case sensitive routing");
  app.use((req, res, next) => {
    res.set("cache-control", "no-store");
    if (
      req.method !== "POST" ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.url.includes("?")
    )
      return res.status(403).end();
    if (
      req.headers["content-type"] !== "application/json" ||
      req.headers["content-encoding"]
    )
      return res.status(415).end();
    next();
  });
  app.use(
    express.raw({ type: "application/json", limit: 4096, inflate: false }),
  );
  app.post("/notice", async (req, res) => {
    const signature = req.headers["x-sim-signature"];
    if (typeof signature !== "string") return res.status(400).end();
    try {
      await inbox.accept(req.body, signature);
      return res.status(204).end();
    } catch (error) {
      return res.status(error instanceof InvalidPayment ? 400 : 503).end();
    }
  });
  app.post(["/checkout", "/return"], async (req, res) => {
    const actor = sessions.get(req.headers.authorization ?? "");
    if (
      !actor ||
      req.headersDistinct.authorization?.length !== 1 ||
      req.headers.origin !== "http://" + req.headers.host
    )
      return res.status(403).end();
    const start = req.path === "/checkout";
    let orderId: string, key: string;
    try {
      const input = JSON.parse(req.body.toString("utf8"));
      orderId = input.orderId;
      key = input.key;
      if (
        !paymentId(orderId) ||
        (start && !paymentId(key)) ||
        Object.keys(input).length !== (start ? 2 : 1)
      )
        return res.status(400).end();
    } catch {
      return res.status(400).end();
    }
    try {
      const result = start
        ? await checkout.start(actor, { orderId, key })
        : checkout.returned(actor, orderId);
      return res.status(start ? 201 : 200).json(result);
    } catch (error) {
      const denied =
        error instanceof Error &&
        ["Access denied", "Quote refused", "Checkout refused"].includes(
          error.message,
        );
      return res.status(denied ? 403 : 503).end();
    }
  });
  const failure: ErrorRequestHandler = (error, _req, res, _next) =>
    res.status(error.type === "entity.too.large" ? 413 : 400).end();
  app.use(failure);
  app.use((_req, res) => res.status(404).end());
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Loopback required");
  return {
    origin: "http://127.0.0.1:" + address.port,
    authorize(session: Session) {
      const token = "Bearer " + randomBytes(32).toString("hex");
      sessions.set(token, session);
      return token;
    },
    async close() {
      sessions.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
