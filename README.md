<div align="center">

# Yudzxml Spotify Downloader

**Download musik dari Spotify dalam 8 format audio — MP3 (320/192/128 kbps), M4A, OGG Vorbis, Opus, WAV, dan FLAC — lengkap dengan REST API dan web UI yang bersih.**

[![Author](https://img.shields.io/badge/Author-Yudzxml-1db954?style=flat-square)](https://github.com/Yudzxml)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D18-green?style=flat-square)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/Tests-60%2B%20passing-1db954?style=flat-square)](#testing)

</div>

---

## Fitur

- **8 pilihan format audio** — MP3 320/192/128 kbps, M4A 192 kbps, OGG Vorbis 160 kbps, Opus 160 kbps, WAV (PCM 16-bit), dan FLAC
- **Metadata lengkap** — judul, artis, durasi, tanggal rilis, dan cover album diambil langsung dari halaman embed Spotify (tanpa API key)
- **Tag otomatis** — metadata ditulis ke dalam file audio via FFmpeg
- **Web UI responsif** — tema gelap modern, preview audio langsung, riwayat unduhan, siap mobile
- **REST API bersih** — respons JSON konsisten dengan kode error yang jelas (400/404/429/502/504)
- **Cache per track** — permintaan ulang format yang sama langsung dilayani tanpa konversi ulang
- **Rate limiting** — pembatasan permintaan per IP yang dapat dikonfigurasi
- **Keamanan** — security headers (CSP, nosniff, frame-guard), validasi nama file anti path-traversal, token opsional untuk route file
- **Cleanup otomatis** — file kedaluwarsa dihapus otomatis sesuai TTL
- **Health check** — deteksi ketersediaan yt-dlp dan FFmpeg beserta versinya

## Cara Kerja

```
Link Spotify → metadata (embed/oEmbed Spotify, tanpa auth)
            → pencarian audio terbaik (yt-dlp)
            → konversi format (FFmpeg, tag metadata)
            → file dilayani via /api/file/:name
```

## Persyaratan

| Komponen | Versi | Keterangan |
|---|---|---|
| Node.js | >= 18 | runtime |
| yt-dlp | terbaru | `pip install yt-dlp` atau `brew install yt-dlp` |
| FFmpeg | 4.x+ | konversi & tagging audio |

## Instalasi

```bash
git clone https://github.com/Yudzxml/yudzxml-spotify-downloader.git
cd yudzxml-spotify-downloader
npm install
npm start
```

Server berjalan di `http://localhost:3000`.

### Docker

```bash
docker build -t yudzxml-spotify-downloader .
docker run -p 3000:3000 -v ./downloads:/app/downloads yudzxml-spotify-downloader
```

## Konfigurasi

Semua konfigurasi via environment variable (opsional):

| Variable | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port server |
| `SD_FILES_DIR` | `<tmpdir>/yudzxml-spotify-files` | Folder penyimpanan file audio |
| `SD_FILES_TTL_MIN` | `120` | Usia maksimum file (menit) sebelum dihapus otomatis |
| `SD_YTDLP_BIN` | `yt-dlp` | Path binary yt-dlp |
| `SD_FFMPEG_BIN` | `ffmpeg` | Path binary FFmpeg (opsional, dikirim sebagai `--ffmpeg-location`) |
| `SD_YTDLP_TIMEOUT_MS` | `180000` | Timeout maksimum proses konversi (ms) |
| `SD_RATE_LIMIT` | `30` | Maksimum permintaan per IP per jendela waktu (`0` = nonaktif) |
| `SD_RATE_WINDOW_MS` | `60000` | Jendela waktu rate limit (ms) |
| `SD_FILE_TOKEN` | — | Bila diset, `/api/file/:name` wajib menyertakan `?token=` |
| `SD_TRUST_PROXY` | — | Set `1` bila berjalan di balik reverse proxy (untuk `req.ip` yang benar) |

## REST API

### `GET /` — Web UI

Halaman unduhan siap pakai.

### `GET /api/health`

```json
{
  "success": true,
  "status": "ok",
  "ytdlp": true,
  "ffmpeg": true,
  "ytdlpVersion": "2026.12.06",
  "ffmpegVersion": "7.1.5",
  "uptimeSeconds": 42
}
```

### `GET /api/formats`

Daftar semua format yang didukung beserta default.

### `GET /api/info?url=<link>`

Metadata track tanpa konversi.

```bash
curl "http://localhost:3000/api/info?url=https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT"
```

### `POST /api/download`

```bash
curl -X POST http://localhost:3000/api/download \
  -H "Content-Type: application/json" \
  -d '{"url":"https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT","format":"mp3_320"}'
```

Respons:

```json
{
  "success": true,
  "id": "4cOdK2wGLETKBW3PvgPWqT",
  "title": "Never Gonna Give You Up",
  "artist": "Rick Astley",
  "artists": ["Rick Astley"],
  "duration_ms": 213560,
  "release_date": "1987-11-12",
  "thumbnail": "https://image-cdn-fa.spotifycdn.com/...",
  "format": "mp3_320",
  "ext": "mp3",
  "mime": "audio/mpeg",
  "quality": "320K",
  "size_bytes": 8529188,
  "fileName": "4cOdK2wGLETKBW3PvgPWqT-mp3_320.mp3",
  "servedFromCache": false,
  "file": "/api/file/4cOdK2wGLETKBW3PvgPWqT-mp3_320.mp3",
  "downloadUrl": "http://localhost:3000/api/file/4cOdK2wGLETKBW3PvgPWqT-mp3_320.mp3"
}
```

### `GET /api/file/:name`

Mengunduh file hasil konversi. Mendukung `?token=` bila `SD_FILE_TOKEN` diaktifkan.

### Kode Error

| Kode | HTTP | Arti |
|---|---|---|
| `BAD_REQUEST` | 400 | URL/format/body tidak valid |
| `TRACK_NOT_FOUND` | 404 | Track tidak ditemukan di Spotify |
| `RATE_LIMITED` | 429 | Melebihi batas permintaan (header `Retry-After` disertakan) |
| `SPOTIFY_HTTP` / `SOURCE_FAILED` | 502 | Spotify/konversi gagal |
| `SOURCE_TIMEOUT` | 504 | Konversi melebihi batas waktu |
| `SOURCE_UNAVAILABLE` | 500 | yt-dlp/FFmpeg tidak terpasang |

## Format Audio

| Kode | Ekstensi | Kualitas | MIME |
|---|---|---|---|
| `mp3_320` | .mp3 | 320 kbps | audio/mpeg |
| `mp3_192` | .mp3 | 192 kbps | audio/mpeg |
| `mp3_128` | .mp3 | 128 kbps | audio/mpeg |
| `m4a` | .m4a | 192 kbps | audio/mp4 |
| `ogg` | .ogg | 160 kbps | audio/ogg |
| `opus` | .opus | 160 kbps | audio/opus |
| `wav` | .wav | lossless* | audio/wav |
| `flac` | .flac | lossless* | audio/flac |

\* WAV/FLAC mengonversi ulang sumber streaming terbaik yang tersedia (~128–160 kbps), sehingga tidak menambah detail suara di atas sumbernya.

## Testing

```bash
npm test    # 60+ assertion: semua format, cache, keamanan, rate limit
npm run smoke   # uji live end-to-end dengan Spotify + yt-dlp sungguhan
```

## Struktur Proyek

```
├── server.js          # entry point + graceful shutdown
├── src/
│   ├── app.js         # middleware stack (security, rate limit, error handler)
│   ├── router.js      # REST API routes
│   ├── service.js     # metadata Spotify + pipeline yt-dlp/FFmpeg
│   └── formats.js     # registry 8 format audio
├── public/            # web UI (vanilla HTML/CSS/JS, tanpa build step)
├── test/
│   ├── test.mjs       # test suite (mock Spotify + fake yt-dlp)
│   ├── smoke.mjs      # smoke test live
│   └── fake-ytdlp.sh  # binary yt-dlp palsu untuk pengujian
├── Dockerfile
└── LICENSE
```

## Disclaimer

Proyek ini dibuat untuk **keperluan pribadi dan edukasi**. Hormati hak cipta musisi dan ketentuan layanan platform streaming. Pengguna bertanggung jawab penuh atas cara penggunaan proyek ini. Author tidak berafiliasi dengan Spotify.

## Author

**Yudzxml** — [GitHub](https://github.com/Yudzxml)

Jika proyek ini bermanfaat, berikan ⭐ di [repository ini](https://github.com/Yudzxml/yudzxml-spotify-downloader).
