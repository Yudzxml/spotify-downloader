import path from "node:path";
import express from "express";
import { DEFAULT_FORMAT, FORMATS, formatList, resolveFormat } from "./formats.js";
import {
  ServiceError,
  checkBinaries,
  downloadTrack,
  fetchTrackMeta,
  extractTrackId,
  resolveFilePath
} from "./service.js";

const SPOTIFY_URL_RE = /^(https?:\/\/(open\.)?spotify\.com\/|spotify:track:)/i;

function errorPayload(err) {
  if (err instanceof ServiceError) {
    return { status: err.status, body: { success: false, code: err.code, message: err.message } };
  }
  return {
    status: 500,
    body: { success: false, code: "INTERNAL", message: "Terjadi kesalahan internal server" }
  };
}

export function rateLimit({ store = new Map(), limit = 0, windowMs = 60000 } = {}) {
  return (req, res, next) => {
    if (!limit || limit <= 0) return next();
    const key = req.ip || "unknown";
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader("X-RateLimit-Limit", limit);
      res.setHeader("X-RateLimit-Remaining", limit - 1);
      return next();
    }
    if (entry.count >= limit) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", retryAfter);
      res.setHeader("X-RateLimit-Limit", limit);
      res.setHeader("X-RateLimit-Remaining", 0);
      return res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message: `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`
      });
    }
    entry.count += 1;
    res.setHeader("X-RateLimit-Limit", limit);
    res.setHeader("X-RateLimit-Remaining", limit - entry.count);
    return next();
  };
}

export function createRouter(opts = {}) {
  const router = express.Router();
  const fileToken = () => process.env.SD_FILE_TOKEN || null;

  router.get("/api/health", async (req, res) => {
    try {
      const binaries = await checkBinaries();
      res.json({
        success: true,
        status: binaries.ytdlp && binaries.ffmpeg ? "ok" : "degraded",
        ytdlp: binaries.ytdlp,
        ffmpeg: binaries.ffmpeg,
        ytdlpVersion: binaries.ytdlpVersion,
        ffmpegVersion: binaries.ffmpegVersion,
        uptimeSeconds: Math.round(process.uptime())
      });
    } catch (err) {
      const payload = errorPayload(err);
      res.status(payload.status).json(payload.body);
    }
  });

  router.get("/api/formats", (req, res) => {
    res.json({ success: true, default: DEFAULT_FORMAT, formats: formatList() });
  });

  router.get("/api/info", async (req, res) => {
    try {
      const { url } = req.query;
      if (!url || !SPOTIFY_URL_RE.test(String(url))) {
        throw new ServiceError("BAD_REQUEST", 400, "Parameter url wajib berupa link Spotify yang valid");
      }
      const trackId = extractTrackId(String(url));
      if (!trackId) {
        throw new ServiceError(
          "BAD_REQUEST",
          400,
          "URL bukan link track Spotify yang valid (album dan playlist tidak didukung)"
        );
      }
      const meta = await fetchTrackMeta(trackId);
      res.json({ success: true, ...meta, availableFormats: formatList() });
    } catch (err) {
      const payload = errorPayload(err);
      res.status(payload.status).json(payload.body);
    }
  });

  router.post("/api/download", async (req, res) => {
    try {
      let body = req.body;
      if (typeof body === "string") {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      }
      if (!body || typeof body !== "object") body = {};

      const { url, format = DEFAULT_FORMAT } = body;
      if (!url) {
        throw new ServiceError("BAD_REQUEST", 400, "Parameter url wajib diisi");
      }
      if (!SPOTIFY_URL_RE.test(String(url))) {
        throw new ServiceError("BAD_REQUEST", 400, "URL Spotify tidak valid");
      }
      const formatKey = resolveFormat(String(format));
      if (!formatKey) {
        throw new ServiceError(
          "BAD_REQUEST",
          400,
          `Format tidak didukung. Pilihan: ${Object.keys(FORMATS).join(", ")}`
        );
      }

      const result = await downloadTrack(String(url), formatKey);
      const host = req.get("host") || "localhost";
      const proto = req.protocol || "http";
      res.json({
        ...result,
        file: `/api/file/${result.fileName}`,
        downloadUrl: `${proto}://${host}/api/file/${result.fileName}`
      });
    } catch (err) {
      const payload = errorPayload(err);
      res.status(payload.status).json(payload.body);
    }
  });

  router.get("/api/file/:name", (req, res) => {
    const name = String(req.params.name || "");
    if (!/^[A-Za-z0-9]{22}-[a-z0-9_]{1,20}\.(mp3|m4a|ogg|opus|wav|flac)$/.test(name)) {
      return res.status(400).json({
        success: false,
        code: "BAD_REQUEST",
        message: "Nama file tidak valid"
      });
    }
    const token = fileToken();
    if (token && req.query.token !== token) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: "Token file tidak valid"
      });
    }
    const resolved = resolveFilePath(name);
    if (!resolved) {
      return res.status(404).json({
        success: false,
        code: "NOT_FOUND",
        message: "File belum tersedia atau sudah kedaluwarsa"
      });
    }
    if (req.query.dl === "1") {
      const asRaw = String(req.query.as || "");
      const asName = asRaw
        ? path.basename(asRaw).replace(/[\r\n"\\]/g, "").slice(0, 120)
        : name;
      const asciiFallback = asName.replace(/[^\x20-\x7E]/g, "_") || name;
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(asName)}`
      );
    }
    res.setHeader("Content-Type", resolved.mime);
    return res.sendFile(resolved.filePath);
  });

  return router;
}
