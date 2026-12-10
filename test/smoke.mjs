import http from "http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/app.js";

process.env.SD_FILES_DIR = path.join(os.tmpdir(), `yudzxml-smoke-${process.pid}`);
process.env.SD_RATE_LIMIT = "100";

const TRACK_URL = "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT";

const app = buildApp();
const server = http.createServer(app);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

console.log("== Health check ==");
const health = await (await fetch(`${base}/api/health`)).json();
console.log(JSON.stringify(health));
if (!health.ytdlp || !health.ffmpeg) {
  console.log("yt-dlp / ffmpeg tidak tersedia");
  process.exit(1);
}

console.log("\n== Info metadata (Spotify asli) ==");
const info = await (await fetch(`${base}/api/info?url=${encodeURIComponent(TRACK_URL)}`)).json();
console.log(JSON.stringify({ title: info.title, artist: info.artist, duration_ms: info.duration_ms, release_date: info.release_date }, null, 2));
if (!info.success) process.exit(1);

let allOk = true;
for (const format of ["mp3_320", "opus"]) {
  console.log(`\n== Download live: ${format} ==`);
  const t0 = Date.now();
  const res = await fetch(`${base}/api/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: TRACK_URL, format })
  });
  const data = await res.json();
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`HTTP ${res.status} (${secs}s)`);
  console.log(JSON.stringify(data, null, 2));
  if (!data.success) {
    allOk = false;
    continue;
  }

  const fileRes = await fetch(data.downloadUrl);
  const fileBuf = Buffer.from(await fileRes.arrayBuffer());
  const mb = (fileBuf.length / (1024 * 1024)).toFixed(2);
  console.log(`File: HTTP ${fileRes.status} | ${(fileRes.headers.get("content-type") || "")} | ${mb} MB`);

  const first = fileBuf.subarray(0, 12);
  const signature =
    (first[0] === 0x49 && first[1] === 0x44 && first[2] === 0x33) ||
    (first[0] === 0xff && (first[1] & 0xe0) === 0xe0) ||
    first.subarray(0, 4).toString("latin1") === "OggS" ||
    first.subarray(0, 4).toString("latin1") === "fLaC";
  console.log(`Signature audio valid: ${signature}`);
  if (!(fileRes.status === 200 && fileBuf.length > 500000 && signature)) allOk = false;
}

fs.rmSync(process.env.SD_FILES_DIR, { recursive: true, force: true });
await new Promise((r) => server.close(r));

console.log(allOk ? "\nSMOKE TEST LULUS" : "\nSMOKE TEST GAGAL");
process.exit(allOk ? 0 : 1);
