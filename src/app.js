import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createRouter, rateLimit } from "./router.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' https: data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
  );
  next();
}

function notFound(req, res) {
  res.status(404).json({
    success: false,
    code: "NOT_FOUND",
    message: "Endpoint tidak ditemukan"
  });
}

function errorHandler(err, req, res, next) {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      code: "BAD_REQUEST",
      message: "Body JSON tidak valid"
    });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      code: "PAYLOAD_TOO_LARGE",
      message: "Body terlalu besar"
    });
  }
  console.error(err);
  return res.status(500).json({
    success: false,
    code: "INTERNAL",
    message: "Terjadi kesalahan internal server"
  });
}

export function buildApp(opts = {}) {
  const app = express();
  if (process.env.SD_TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(securityHeaders);
  app.use(
    rateLimit({
      store: opts.rateStore,
      limit: envInt("SD_RATE_LIMIT", 30),
      windowMs: envInt("SD_RATE_WINDOW_MS", 60000)
    })
  );
  app.use(express.json({ limit: "100kb" }));
  app.use(express.static(path.join(__dirname, "..", "public"), { maxAge: "1h" }));
  app.use(createRouter());
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
