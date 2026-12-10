export const FORMATS = {
  "mp3_320": { ext: "mp3", mime: "audio/mpeg", quality: "320K", label: "MP3 320 kbps" },
  "mp3_192": { ext: "mp3", mime: "audio/mpeg", quality: "192K", label: "MP3 192 kbps" },
  "mp3_128": { ext: "mp3", mime: "audio/mpeg", quality: "128K", label: "MP3 128 kbps" },
  "m4a": { ext: "m4a", mime: "audio/mp4", quality: "192K", label: "M4A 192 kbps" },
  "ogg": { ext: "ogg", mime: "audio/ogg", quality: "160K", label: "OGG Vorbis 160 kbps" },
  "opus": { ext: "opus", mime: "audio/opus", quality: "160K", label: "Opus 160 kbps" },
  "wav": { ext: "wav", mime: "audio/wav", label: "WAV (PCM 16-bit)" },
  "flac": { ext: "flac", mime: "audio/flac", label: "FLAC" }
};

export const DEFAULT_FORMAT = "mp3_320";

export const FILE_EXTENSIONS = Object.values(FORMATS)
  .map((f) => f.ext)
  .filter((v, i, a) => a.indexOf(v) === i);

export function resolveFormat(name) {
  return Object.prototype.hasOwnProperty.call(FORMATS, name) ? name : null;
}

export function formatList() {
  return Object.entries(FORMATS).map(([key, f]) => ({
    key,
    ext: f.ext,
    mime: f.mime,
    quality: f.quality || null,
    label: f.label
  }));
}
