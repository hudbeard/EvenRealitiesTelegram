import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "../store.js";
import type { LoginManager } from "./login.js";
import { loginRoutes } from "./login-routes.js";
import { ownerPage } from "./owner-page.js";

export function ownerApp(options: { origin: URL; loopback: URL; key: string; store: Store; logins?: LoginManager; canLink: () => boolean }) {
  const { origin, loopback, key, store, logins, canLink } = options;
  const app = express();
  app.disable("x-powered-by");
  const expected = Buffer.from("Basic " + Buffer.from("fieldline:" + key).toString("base64"));
  app.use((req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
    const target = req.get("host") === origin.host ? origin : req.get("host") === loopback.host ? loopback : undefined;
    if (!target || (req.get("origin") && req.get("origin") !== target.origin))
      return res.status(403).json({ error: "Use the configured private owner origin." });
    const auth = Buffer.from(req.get("authorization") ?? "");
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res.set("WWW-Authenticate", 'Basic realm="Fieldline owner", charset="UTF-8"');
      return res.status(401).json({ error: "Owner authentication required." });
    }
    if (req.method === "POST" && (!req.is("application/json") ||
      (!req.get("origin") && req.get("x-fieldline-cli") !== "1"))) {
      return res.status(403).json({ error: "Use the owner page or local CLI." });
    }
    next();
  });
  app.use(express.json({ limit: "1kb" }));
  if (logins) {
    app.get("/login", (_req, res) => {
      const nonce = randomBytes(18).toString("base64");
      res.set("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
      res.type("html").send(ownerPage(nonce));
    });
    app.post("/api/login/qr/start", (req, res, next) => {
      if (!canLink()) return res.status(409).json({ error: "An account is already configured. Use the owner unlink procedure before relinking." });
      if (req.body?.explicit !== true) return res.status(400).json({ error: "Start QR sign-in explicitly." });
      next();
    });
    app.use("/api", loginRoutes(logins, { qrOnly: true }));
  }
  app.post("/api/pair/approve", (req, res) => {
    const code = req.body?.code;
    res.json({ approved: typeof code === "string" && /^\d{6}$/.test(code) && store.approve(code) });
  });
  app.post("/api/pair/revoke-all", (_req, res) => {
    store.revokeAll();
    res.json({ revoked: true });
  });
  app.use((_req, res) => res.status(404).json({ error: "Not found." }));
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status === 413 ? 413 : err.status === 400 ? 400 : 503).json({ error: "Owner request could not be completed." });
  });
  return app;
}
