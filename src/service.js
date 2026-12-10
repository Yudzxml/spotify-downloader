import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMATS } from "./formats.js";

const TRACK_ID_RE = /^[A-Za-z0-9]{22}$/;
const NEXT_DATA_RE = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/;
const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36";

const inflight = new Map();

export class ServiceError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function spotifyBase() {
  return process.env.SD_SPOTIFY_BASE || "https://open.spotify.com";
}

export function ytdlpBin() {
  return process.env.SD_YTDLP_BIN || "yt-dlp";
}

export function ffmpegBin() {
  return process.env.SD_FFMPEG_BIN || "ffmpeg";
}

function ytdlpTimeoutMs() {
  return envInt("SD_YTDLP_TIMEOUT_MS", 180000);
}

export function filesDir() {
  const dir =
    process.env.SD_FILES_DIR || path.join(os.tmpdir(), "yudzxml-spotify-files");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function extractTrackId(input) {
  if (typeof input !== "string") return null;
  const uri = input.match(/^spotify:track:([A-Za-z0-9]{22})$/i);
  if (uri) return uri[1];
  const url = input.match(/track\/([A-Za-z0-9]{22})/i);
  return url ? url[1] : null;
}

function fileNameFor(trackId, formatKey) {
  return `${trackId}-${formatKey}.${FORMATS[formatKey].ext}`;
}

function cleanupOldFiles(dir) {
  const ttl = envInt("SD_FILES_TTL_MIN", 120) * 60 * 1000;
  const now = Date.now();
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^[A-Za-z0-9]{22}-[a-z0-9_]{1,20}\.(mp3|m4a|ogg|opus|wav|flac)$/.test(name)) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (now - st.mtimeMs > ttl) fs.unlinkSync(path.join(dir, name));
    } catch {}
  }
}

async function fetchWithTimeout(url, ms = 15000) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/json;q=0.9,*/*;q=0.8"
    },
    signal: AbortSignal.timeout(ms)
  });
  if (!res.ok) {
    if (res.status === 404) {
      throw new ServiceError(
        "TRACK_NOT_FOUND",
        404,
        "Track tidak ditemukan di Spotify. Pastikan URL adalah link track yang valid."
      );
    }
    throw new ServiceError(
      "SPOTIFY_HTTP",
      502,
      `Spotify merespons HTTP ${res.status}`
    );
  }
  return res;
}

export async function fetchTrackMeta(trackId) {
  const meta = {
    id: trackId,
    title: null,
    artist: null,
    artists: [],
    duration_ms: null,
    release_date: null,
    thumbnail: null
  };

  try {
    const res = await fetchWithTimeout(`${spotifyBase()}/embed/track/${trackId}`);
    const html = await res.text();
    const match = html.match(NEXT_DATA_RE);
    if (match) {
      const entity =
        JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity || null;
      if (entity) {
        meta.title = entity.name || entity.title || null;
        if (Array.isArray(entity.artists)) {
          meta.artists = entity.artists.map((a) => a?.name).filter(Boolean);
          meta.artist = meta.artists.join(", ") || null;
        }
        if (entity.duration) meta.duration_ms = Number(entity.duration) || null;
        if (entity.releaseDate?.isoString) {
          meta.release_date = String(entity.releaseDate.isoString).slice(0, 10);
        }
      }
    }
  } catch (err) {
    if (err instanceof ServiceError) throw err;
  }

  try {
    const url = `${spotifyBase()}/oembed?url=${encodeURIComponent(
      `https://open.spotify.com/track/${trackId}`
    )}`;
    const res = await fetchWithTimeout(url);
    const data = await res.json();
    if (!meta.title && data.title) meta.title = data.title;
    if (data.thumbnail_url) meta.thumbnail = data.thumbnail_url;
  } catch {
    if (!meta.title && process.env.SD_SPOTIFY_BASE) {
      throw new ServiceError(
        "SPOTIFY_HTTP",
        502,
        "Gagal mengambil metadata track dari Spotify"
      );
    }
  }

  if (!meta.title) {
    throw new ServiceError(
      "TRACK_NOT_FOUND",
      404,
      "Track tidak ditemukan. Pastikan URL adalah link track Spotify yang valid."
    );
  }

  return meta;
}

function runYtDlp(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      ytdlpBin(),
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === "ENOENT") {
            reject(
              new ServiceError(
                "SOURCE_UNAVAILABLE",
                500,
                "yt-dlp tidak ditemukan. Install dengan: pip install yt-dlp"
              )
            );
            return;
          }
          if (err.killed) {
            reject(
              new ServiceError(
                "SOURCE_TIMEOUT",
                504,
                "Proses konversi melebihi batas waktu"
              )
            );
            return;
          }
          const detail = String(stderr || err.message || "")
            .trim()
            .split("\n")
            .slice(-3)
            .join("; ");
          reject(
            new ServiceError(
              "SOURCE_FAILED",
              502,
              `Konversi audio gagal: ${detail.slice(0, 300)}`
            )
          );
          return;
        }
        resolve(String(stdout || ""));
      }
    );
  });
}

function buildArgs(formatKey, meta, trackId, dir) {
  const format = FORMATS[formatKey];
  const query = `${meta.artist ? `${meta.artist} ` : ""}${meta.title}`;
  const args = [
    "--quiet",
    "--no-warnings",
    "--no-progress",
    "--no-playlist",
    "--force-overwrites",
    "--socket-timeout",
    "20",
    "-f",
    "bestaudio/best",
    "-x",
    "--audio-format",
    format.ext
  ];
  if (format.quality) args.push("--audio-quality", format.quality);
  const ffmpegPath = process.env.SD_FFMPEG_BIN;
  if (ffmpegPath) args.push("--ffmpeg-location", ffmpegPath);
  args.push(
    "--add-metadata",
    "-o",
    path.join(dir, `${trackId}.%(ext)s`),
    "--print",
    "after_move:filepath",
    `ytsearch1:${query}`
  );
  return args;
}

async function convertTrack(trackId, formatKey, meta) {
  const dir = filesDir();
  cleanupOldFiles(dir);

  const finalName = fileNameFor(trackId, formatKey);
  const finalPath = path.join(dir, finalName);
  const out = await runYtDlp(buildArgs(formatKey, meta, trackId, dir), ytdlpTimeoutMs());

  const printed = out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  const produced =
    printed && fs.existsSync(printed)
      ? printed
      : path.join(dir, `${trackId}.${FORMATS[formatKey].ext}`);

  if (!fs.existsSync(produced) || fs.statSync(produced).size === 0) {
    throw new ServiceError(
      "SOURCE_FAILED",
      502,
      "Konversi selesai tetapi file audio tidak ditemukan"
    );
  }
  if (path.resolve(produced) !== path.resolve(finalPath)) {
    fs.renameSync(produced, finalPath);
  }
  return finalPath;
}

export async function downloadTrack(spotifyUrl, formatKey) {
  const trackId = extractTrackId(spotifyUrl);
  if (!trackId || !TRACK_ID_RE.test(trackId)) {
    throw new ServiceError(
      "BAD_REQUEST",
      400,
      "URL bukan link track Spotify yang valid (album dan playlist tidak didukung)"
    );
  }

  const finalName = fileNameFor(trackId, formatKey);
  const key = `${trackId}:${formatKey}`;
  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    const meta = await fetchTrackMeta(trackId);
    const dir = filesDir();
    const finalPath = path.join(dir, finalName);

    let servedFromCache = false;
    try {
      const st = fs.statSync(finalPath);
      if (st.isFile() && st.size > 0) servedFromCache = true;
    } catch {}

    if (!servedFromCache) {
      await convertTrack(trackId, formatKey, meta);
    }

    const size = fs.statSync(finalPath).size;
    const format = FORMATS[formatKey];
    return {
      success: true,
      id: trackId,
      title: meta.title,
      artist: meta.artist,
      artists: meta.artists,
      duration_ms: meta.duration_ms,
      release_date: meta.release_date,
      thumbnail: meta.thumbnail,
      format: formatKey,
      ext: format.ext,
      mime: format.mime,
      quality: format.quality || null,
      size_bytes: size,
      fileName: finalName,
      servedFromCache
    };
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

export function resolveFilePath(fileName) {
  const match = fileName.match(
    /^([A-Za-z0-9]{22})-([a-z0-9_]{1,20})\.(mp3|m4a|ogg|opus|wav|flac)$/
  );
  if (!match) return null;
  const format = FORMATS[match[2]];
  if (!format) return null;
  const filePath = path.join(filesDir(), match[0]);
  if (!fs.existsSync(filePath)) return null;
  return { filePath, mime: format.mime, ext: format.ext };
}

export function checkBinaries() {
  const probe = (bin, args) =>
    new Promise((resolve) => {
      execFile(bin, args, { timeout: 10000, windowsHide: true }, (err, stdout) => {
        resolve(err ? null : String(stdout).trim().split("\n")[0] || null);
      });
    });
  return Promise.all([
    probe(ytdlpBin(), ["--version"]),
    probe(ffmpegBin(), ["-version"])
  ]).then(([ytdlpVersion, ffmpegVersion]) => ({
    ytdlp: Boolean(ytdlpVersion),
    ffmpeg: Boolean(ffmpegVersion),
    ytdlpVersion: ytdlpVersion || null,
    ffmpegVersion: ffmpegVersion ? ffmpegVersion.replace(/^ffmpeg version /i, "").split(" ")[0] : null
  }));
}
