import http from "http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { buildApp } from "../src/app.js";
import { rateLimit } from "../src/router.js";

let failures = 0;

function check(name, condition, detail = "") {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name} ${detail}`);
  }
}

const TRACK_ID = "4cOdK2wGLETKBW3PvgPWqT";
const TRACK_URL = `https://open.spotify.com/track/${TRACK_ID}`;

const FIXTURE = path.join(os.tmpdir(), `yudzxml-fixture-${process.pid}.mp3`);
const buf = Buffer.alloc(16384);
buf.write("ID3", 0);
for (let i = 3; i < buf.length; i++) buf[i] = i % 251;
fs.writeFileSync(FIXTURE, buf);

const QUERY_LOG = path.join(os.tmpdir(), `yudzxml-query-${process.pid}.log`);
fs.rmSync(QUERY_LOG, { force: true });
process.env.FAKE_FIXTURE = FIXTURE;
process.env.FAKE_QUERY_LOG = QUERY_LOG;
fs.chmodSync(new URL("./fake-ytdlp.sh", import.meta.url), 0o755);

process.env.SD_YTDLP_BIN = new URL("./fake-ytdlp.sh", import.meta.url).pathname;
process.env.SD_FFMPEG_BIN = "/usr/bin/ffmpeg";
process.env.SD_FILES_DIR = path.join(os.tmpdir(), `yudzxml-files-${process.pid}`);
process.env.SD_RATE_LIMIT = "100000";
process.env.SD_TIMEOUT_MS = "20000";

let scenario = "happy";

function sendJson(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(obj));
}

function embedHtml(id) {
  const json = JSON.stringify({
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: "Never Gonna Give You Up",
              uri: `spotify:track:${id}`,
              artists: [{ name: "Rick Astley" }],
              duration: 213560,
              releaseDate: { isoString: "1987-11-12T00:00:00Z" }
            }
          }
        }
      }
    }
  });
  return `<!DOCTYPE html><html><head><script id="__NEXT_DATA__" type="application/json">${json}</script></head><body></body></html>`;
}

const spotifyMock = http.createServer((req, res) => {
  const url = req.url;
  if (url.startsWith("/embed/track/")) {
    if (scenario === "meta500") { res.statusCode = 500; return res.end("err"); }
    if (scenario === "meta404") { res.statusCode = 404; return res.end("no track"); }
    res.setHeader("Content-Type", "text/html");
    return res.end(embedHtml(url.split("/").pop()));
  }
  if (url.startsWith("/oembed")) {
    if (scenario === "meta500" || scenario === "meta404") {
      res.statusCode = 500;
      return res.end("err");
    }
    return sendJson(res, 200, {
      title: "Never Gonna Give You Up",
      thumbnail_url: "https://mock.example/thumb.jpg"
    });
  }
  res.statusCode = 404;
  res.end("not found");
});

const app = buildApp();
const server = http.createServer(app);

const BASE = "http://127.0.0.1";

async function get(pathname, headers = {}) {
  const res = await fetch(`${BASE}:${port}${pathname}`, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

async function post(pathname, body, headers = {}) {
  const res = await fetch(`${BASE}:${port}${pathname}`, {
    method: "POST",
    headers,
    body
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

const JSON_HEADERS = { "Content-Type": "application/json" };

let port;

const EXPECTED = {
  "mp3_320": { ext: "mp3", mime: "audio/mpeg" },
  "mp3_192": { ext: "mp3", mime: "audio/mpeg" },
  "mp3_128": { ext: "mp3", mime: "audio/mpeg" },
  "m4a": { ext: "m4a", mime: "audio/mp4" },
  "ogg": { ext: "ogg", mime: "audio/ogg" },
  "opus": { ext: "opus", mime: "audio/opus" },
  "wav": { ext: "wav", mime: "audio/wav" },
  "flac": { ext: "flac", mime: "audio/flac" }
};

async function run() {
  await new Promise((r) => spotifyMock.listen(0, "127.0.0.1", r));
  process.env.SD_SPOTIFY_BASE = `http://127.0.0.1:${spotifyMock.address().port}`;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;

  const home = await get("/");
  check("F1 halaman utama -> 200 HTML", home.status === 200 && (home.headers.get("content-type") || "").includes("text/html"));
  check("F1 branding Yudzxml ada", home.text.includes("Yudzxml"));
  check("F1 CSP header terpasang", (home.headers.get("content-security-policy") || "").includes("default-src 'self'"));
  check("F1 nosniff", home.headers.get("x-content-type-options") === "nosniff");

  const css = await get("/style.css");
  check("F2 style.css -> 200", css.status === 200 && css.text.includes(".format-chip"));
  const js = await get("/app.js");
  check("F3 app.js -> 200", js.status === 200 && js.text.includes("handleSearch"));

  const health = await get("/api/health");
  check("A1 health -> ok", health.status === 200 && health.json?.status === "ok", JSON.stringify(health.json));
  check("A1 ytdlp+ffmpeg terdeteksi", health.json?.ytdlp === true && health.json?.ffmpeg === true);
  check("A1 security headers", health.headers.get("x-frame-options") === "DENY" && health.headers.get("referrer-policy") === "no-referrer");

  const formats = await get("/api/formats");
  check("A2 formats -> 8 pilihan", formats.status === 200 && formats.json?.formats?.length === 8, JSON.stringify(formats.json));
  check("A2 default mp3_320", formats.json?.default === "mp3_320");

  const info = await get(`/api/info?url=${encodeURIComponent(TRACK_URL)}`);
  check("A3 info -> metadata lengkap", info.status === 200 && info.json?.title === "Never Gonna Give You Up", JSON.stringify(info.json));
  check("A3 artist", info.json?.artist === "Rick Astley");
  check("A3 duration_ms", info.json?.duration_ms === 213560);
  check("A3 release_date", info.json?.release_date === "1987-11-12");
  check("A3 thumbnail", info.json?.thumbnail === "https://mock.example/thumb.jpg");

  const infoUri = await get(`/api/info?url=${encodeURIComponent(`spotify:track:${TRACK_ID}`)}`);
  check("A4 URI spotify:track: diterima", infoUri.status === 200 && infoUri.json?.id === TRACK_ID);

  const noUrl = await get("/api/info");
  check("A5 info tanpa url -> 400", noUrl.status === 400 && noUrl.json?.code === "BAD_REQUEST");

  const badUrl = await get(`/api/info?url=${encodeURIComponent("https://youtube.com/watch?v=x")}`);
  check("A6 info url non-Spotify -> 400", badUrl.status === 400);

  const albumUrl = await get(`/api/info?url=${encodeURIComponent("https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3")}`);
  check("A7 URL album -> 400 (bukan track)", albumUrl.status === 400, JSON.stringify(albumUrl.json));

  scenario = "meta404";
  const nf = await get(`/api/info?url=${encodeURIComponent(TRACK_URL)}`);
  check("A8 Spotify 404 -> TRACK_NOT_FOUND 404", nf.status === 404 && nf.json?.code === "TRACK_NOT_FOUND", JSON.stringify(nf.json));

  scenario = "meta500";
  const err500 = await get(`/api/info?url=${encodeURIComponent(TRACK_URL)}`);
  check("A9 Spotify 500 -> SPOTIFY_HTTP 502", err500.status === 502 && err500.json?.code === "SPOTIFY_HTTP", JSON.stringify(err500.json));

  scenario = "happy";

  const noBody = await post("/api/download", "{}", JSON_HEADERS);
  check("A10 download tanpa url -> 400", noBody.status === 400);

  const badFormat = await post("/api/download", JSON.stringify({ url: TRACK_URL, format: "aac" }), JSON_HEADERS);
  check("A11 format tak dikenal -> 400 + daftar format", badFormat.status === 400 && (badFormat.json?.message || "").includes("mp3_320"), JSON.stringify(badFormat.json));

  const badJson = await post("/api/download", "{url:", JSON_HEADERS);
  check("A12 body JSON rusak -> 400", badJson.status === 400, JSON.stringify(badJson.json));

  let firstDownload = null;
  for (const [formatKey, expected] of Object.entries(EXPECTED)) {
    const r = await post("/api/download", JSON.stringify({ url: TRACK_URL, format: formatKey }), JSON_HEADERS);
    const okBase = r.status === 200 && r.json?.success === true;
    check(`D1 ${formatKey} -> 200`, okBase, `status=${r.status} ${r.text.slice(0, 180)}`);
    if (!okBase) continue;
    check(`D1 ${formatKey} ext+mime benar`, r.json?.ext === expected.ext && r.json?.mime === expected.mime, JSON.stringify(r.json));
    check(`D1 ${formatKey} fileName sesuai pola`, r.json?.fileName === `${TRACK_ID}-${formatKey}.${expected.ext}`);
    check(`D1 ${formatKey} downloadUrl absolut`, r.json?.downloadUrl === `${BASE}:${port}/api/file/${r.json?.fileName}`);

    const fileRes = await fetch(r.json.downloadUrl);
    const fileBuf = Buffer.from(await fileRes.arrayBuffer());
    check(`D1 ${formatKey} GET file -> 200`, fileRes.status === 200);
    check(`D1 ${formatKey} content-type`, (fileRes.headers.get("content-type") || "").startsWith(expected.mime));
    check(`D1 ${formatKey} isi = fixture`, fileBuf.equals(fs.readFileSync(FIXTURE)));
    if (formatKey === "mp3_320") firstDownload = r.json;
  }

  const again = await post("/api/download", JSON.stringify({ url: TRACK_URL, format: "mp3_320" }), JSON_HEADERS);
  check("D2 request ulang -> cache hit", again.status === 200 && again.json?.servedFromCache === true, JSON.stringify(again.json));
  check("D2 size_bytes dilaporkan", again.json?.size_bytes === 16384);

  const queries = fs.existsSync(QUERY_LOG) ? fs.readFileSync(QUERY_LOG, "utf8").trim().split("\n") : [];
  check("D3 query yt-dlp = artist + title", queries.includes("Rick Astley Never Gonna Give You Up"), queries.join(" | "));
  check("D3 8 format = 8 konversi, cache tidak menambah", queries.length === 8, `total=${queries.length}`);

  const cacheBypass = await post("/api/download", JSON.stringify({ url: TRACK_URL, format: "mp3_320" }), JSON_HEADERS);
  check("D4 metadata tetap utuh di respons cache", cacheBypass.json?.title === "Never Gonna Give You Up" && cacheBypass.json?.duration_ms === 213560);

  const missingBinDir = path.join(os.tmpdir(), `yudzxml-empty-${process.pid}`);
  process.env.SD_FILES_DIR = missingBinDir;
  process.env.SD_YTDLP_BIN = "/nonexistent/ytdlp";
  const noBin = await post("/api/download", JSON.stringify({ url: TRACK_URL }), JSON_HEADERS);
  check("A13 binary hilang -> 500 SOURCE_UNAVAILABLE", noBin.status === 500 && noBin.json?.code === "SOURCE_UNAVAILABLE", JSON.stringify(noBin.json));
  process.env.SD_YTDLP_BIN = new URL("./fake-ytdlp.sh", import.meta.url).pathname;
  process.env.SD_FILES_DIR = path.join(os.tmpdir(), `yudzxml-files-${process.pid}`);
  fs.rmSync(missingBinDir, { recursive: true, force: true });

  const traversal = await get("/api/file/..%2F..%2Fetc%2Fpasswd");
  check("A14 path traversal -> 400", traversal.status === 400);

  const notFoundFile = await get(`/api/file/${"a".repeat(22)}-mp3_320.mp3`);
  check("A15 file tidak ada -> 404", notFoundFile.status === 404);

  process.env.SD_FILE_TOKEN = "rahasia-token";
  const noTok = await get(`/api/file/${firstDownload?.fileName || `${TRACK_ID}-mp3_320.mp3`}`);
  check("A16 file tanpa token -> 403", noTok.status === 403);
  const withTok = await get(`/api/file/${firstDownload?.fileName || `${TRACK_ID}-mp3_320.mp3`}?token=rahasia-token`);
  check("A16 file dengan token -> 200", withTok.status === 200);
  delete process.env.SD_FILE_TOKEN;

  const dl = await get(`/api/file/${firstDownload?.fileName}?dl=1&as=${encodeURIComponent("Rick Astley - Never Gonna Give You Up.mp3")}`);
  check("A20 dl=1 -> attachment", (dl.headers.get("content-disposition") || "").includes("attachment"));
  check("A20 nama file UTF-8 (filename*)", (dl.headers.get("content-disposition") || "").includes(encodeURIComponent("Rick Astley - Never Gonna Give You Up.mp3")));
  const inline = await get(`/api/file/${firstDownload?.fileName}`);
  check("A20 tanpa dl=1 -> tanpa attachment", !(inline.headers.get("content-disposition") || "").includes("attachment"));

  const nfRoute = await get("/api/tidak-ada");
  check("A17 endpoint tak dikenal -> 404 JSON", nfRoute.status === 404 && nfRoute.json?.code === "NOT_FOUND");

  const store = new Map();
  const limiter = rateLimit({ store, limit: 3, windowMs: 60000 });
  const mini = express();
  mini.use(limiter);
  mini.get("/x", (req, res) => res.json({ ok: true }));
  const miniServer = http.createServer(mini);
  await new Promise((r) => miniServer.listen(0, "127.0.0.1", r));
  const miniPort = miniServer.address().port;
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${BASE}:${miniPort}/x`);
    codes.push(res.status);
    if (i === 2) {
      const remaining = res.headers.get("x-ratelimit-remaining");
      check("A18 header ratelimit benar", remaining === "0", `remaining=${remaining}`);
    }
  }
  const rl429 = await fetch(`${BASE}:${miniPort}/x`);
  const retryAfter = rl429.headers.get("retry-after");
  check("A18 rate limit -> 429 pada permintaan ke-4", codes.join(",") === "200,200,200,429" && rl429.status === 429, codes.join(","));
  check("A18 Retry-After ada", Number(retryAfter) > 0, `retry-after=${retryAfter}`);
  await new Promise((r) => miniServer.close(r));

  const healthBin = await get("/api/health");
  check("A19 health ytdlpVersion", healthBin.json?.ytdlpVersion === "fake-1.0", JSON.stringify(healthBin.json));

  fs.rmSync(process.env.SD_FILES_DIR, { recursive: true, force: true });
  fs.rmSync(FIXTURE, { force: true });
  fs.rmSync(QUERY_LOG, { force: true });
}

try {
  await run();
  console.log(failures === 0 ? "\nSEMUA TES LULUS" : `\n${failures} TES GAGAL`);
  process.exitCode = failures === 0 ? 0 : 1;
} catch (err) {
  console.error("Error harness:", err);
  process.exitCode = 1;
} finally {
  spotifyMock.close();
  await new Promise((r) => server.close(r));
}
