(() => {
  "use strict";

  const REPO_URL = "https://github.com/Yudzxml/yudzxml-spotify-downloader";

  const els = {
    form: document.getElementById("dl-form"),
    urlInput: document.getElementById("url-input"),
    pasteBtn: document.getElementById("paste-btn"),
    formatGrid: document.getElementById("format-grid"),
    searchBtn: document.getElementById("search-btn"),
    status: document.getElementById("form-status"),
    recent: document.getElementById("recent"),
    recentList: document.getElementById("recent-list"),
    result: document.getElementById("result"),
    thumb: document.getElementById("r-thumb"),
    title: document.getElementById("r-title"),
    artist: document.getElementById("r-artist"),
    duration: document.getElementById("r-duration"),
    format: document.getElementById("r-format"),
    size: document.getElementById("r-size"),
    audio: document.getElementById("r-audio"),
    download: document.getElementById("r-download"),
    downloadLabel: document.querySelector("#r-download .btn-label"),
    downloadSpinner: document.querySelector("#r-download .spinner"),
    rError: document.getElementById("r-error"),
    formatTable: document.getElementById("format-table-body"),
    githubLink: document.getElementById("github-link")
  };

  const SPOTIFY_RE = /^(https?:\/\/(open\.)?spotify\.com\/|spotify:track:)/i;
  let selectedFormat = "mp3_320";
  let currentInfo = null;

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = String(str);
    return div.innerHTML;
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const total = Math.round(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
  }

  function setStatus(message, type = "") {
    els.status.textContent = message;
    els.status.className = `form-status${type ? ` ${type}` : ""}`;
  }

  function setBusy(button, busy) {
    const spinner = button.querySelector(".spinner");
    const label = button.querySelector(".btn-label");
    if (spinner) spinner.hidden = !busy;
    button.disabled = busy;
    if (label && busy) {
      button.dataset.originalLabel = label.textContent;
      label.textContent = "Memproses...";
    } else if (label && button.dataset.originalLabel) {
      label.textContent = button.dataset.originalLabel;
    }
  }

  function saveHistory(info, formatKey) {
    let history = [];
    try {
      history = JSON.parse(localStorage.getItem("yudzxml_history") || "[]");
    } catch {}
    history.unshift({
      url: els.urlInput.value.trim(),
      title: info.title,
      artist: info.artist || "",
      format: formatKey
    });
    history = history.slice(0, 6);
    try {
      localStorage.setItem("yudzxml_history", JSON.stringify(history));
    } catch {}
    renderHistory();
  }

  function renderHistory() {
    let history = [];
    try {
      history = JSON.parse(localStorage.getItem("yudzxml_history") || "[]");
    } catch {}
    if (!history.length) {
      els.recent.classList.add("hidden");
      return;
    }
    els.recent.classList.remove("hidden");
    els.recentList.innerHTML = history
      .map(
        (h) =>
          `<li><a href="${escapeHtml(h.url)}">${escapeHtml(
            `${h.title}${h.artist ? ` — ${h.artist}` : ""} (${h.format})`
          )}</a></li>`
      )
      .join("");
  }

  function renderFormats(formats, defaultKey) {
    els.formatGrid.innerHTML = formats
      .map(
        (f) => `
        <label class="format-chip">
          <input type="radio" name="format" value="${escapeHtml(f.key)}"
            ${f.key === defaultKey ? "checked" : ""}>
          <span>${escapeHtml(f.label)}</span>
        </label>`
      )
      .join("");
    els.formatGrid.querySelectorAll("input").forEach((input) => {
      input.addEventListener("change", () => {
        selectedFormat = input.value;
        if (currentInfo) {
          els.format.textContent = currentInfo.formatLabel || selectedFormat.toUpperCase();
          els.size.textContent = "";
        }
      });
    });
    selectedFormat = defaultKey;
  }

  function renderFormatTable(formats) {
    els.formatTable.innerHTML = formats
      .map(
        (f) => `
        <tr>
          <td>${escapeHtml(f.label)}</td>
          <td><code>${escapeHtml(f.key)}</code></td>
          <td>.${escapeHtml(f.ext)}</td>
          <td>${escapeHtml(f.quality ? f.quality.replace("K", " kbps") : "lossless")}</td>
          <td>${escapeHtml(f.mime)}</td>
        </tr>`
      )
      .join("");
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options);
    let data = null;
    try {
      data = await res.json();
    } catch {}
    if (!res.ok) {
      const message =
        data && data.message ? data.message : `Terjadi kesalahan (HTTP ${res.status})`;
      const error = new Error(message);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  async function handleSearch(event) {
    event.preventDefault();
    const url = els.urlInput.value.trim();
    if (!url) {
      setStatus("Masukkan link Spotify terlebih dahulu.", "error");
      els.urlInput.focus();
      return;
    }
    if (!SPOTIFY_RE.test(url)) {
      setStatus("Link harus dari open.spotify.com atau URI spotify:track:.", "error");
      return;
    }

    els.result.classList.add("hidden");
    els.rError.hidden = true;
    setBusy(els.searchBtn, true);
    setStatus("Mengambil informasi lagu...");

    try {
      const res = await fetch(`/api/info?url=${encodeURIComponent(url)}`);
      const info = await res.json();
      if (!res.ok || !info.success) {
        throw new Error(info.message || "Gagal mengambil informasi lagu");
      }
      currentInfo = info;
      showResult(info);
      setStatus("Lagu ditemukan. Pilih format lalu klik Unduh.", "success");
      els.result.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (err) {
      setStatus(err.message, "error");
    } finally {
      setBusy(els.searchBtn, false);
    }
  }

  function showResult(info) {
    els.title.textContent = info.title || "Tidak diketahui";
    els.artist.textContent = info.artist || "";
    els.duration.textContent = formatDuration(info.duration_ms)
      ? `Durasi ${formatDuration(info.duration_ms)}`
      : "";
    const chip = document.querySelector(`#format-grid input[value="${selectedFormat}"]`);
    els.format.textContent = chip
      ? chip.parentElement.querySelector("span").textContent
      : selectedFormat.toUpperCase();
    els.size.textContent = "";
    if (info.thumbnail) {
      els.thumb.src = info.thumbnail;
      els.thumb.alt = `Cover ${info.title}`;
    }
    els.audio.src = "";
    els.download.href = "#";
    els.download.removeAttribute("download");
    els.rError.hidden = true;
    els.result.classList.remove("hidden");
  }

  async function handleDownload(event) {
    event.preventDefault();
    if (!currentInfo) return;
    setBusy(els.download, true);
    els.rError.hidden = true;
    els.size.textContent = "";

    try {
      const data = await fetchJson("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: els.urlInput.value.trim(),
          format: selectedFormat
        })
      });

      const prettyName = `${currentInfo.artist ? `${currentInfo.artist} - ` : ""}${currentInfo.title}.${data.ext}`;
      const dlHref = `${data.downloadUrl}?dl=1&as=${encodeURIComponent(prettyName)}`;

      els.download.href = dlHref;
      els.download.setAttribute("download", prettyName);
      els.size.textContent = formatSize(data.size_bytes);
      if (data.servedFromCache) {
        setStatus("Diambil dari cache server (instan).", "success");
      } else {
        setStatus("Siap diunduh.", "success");
      }
      els.audio.src = data.downloadUrl;
      saveHistory(currentInfo, selectedFormat);

      const temp = document.createElement("a");
      temp.href = dlHref;
      temp.download = prettyName;
      document.body.appendChild(temp);
      temp.click();
      temp.remove();
    } catch (err) {
      els.rError.textContent = err.message;
      els.rError.hidden = false;
      setStatus("Gagal memproses unduhan.", "error");
    } finally {
      setBusy(els.download, false);
    }
  }

  async function initPaste() {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      els.pasteBtn.hidden = true;
      return;
    }
    els.pasteBtn.addEventListener("click", async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          els.urlInput.value = text.trim();
          els.urlInput.focus();
        }
      } catch {
        setStatus("Tidak bisa membaca papan klip. Tempel manual ya.", "error");
      }
    });
  }

  async function init() {
    els.githubLink.href = REPO_URL;
    els.form.addEventListener("submit", handleSearch);
    els.download.addEventListener("click", handleDownload);
    renderHistory();

    try {
      const [formatsRes] = await Promise.all([
        fetchJson("/api/formats"),
        initPaste()
      ]);
      renderFormats(formatsRes.formats, formatsRes.default);
      renderFormatTable(formatsRes.formats);
    } catch {
      els.formatGrid.innerHTML =
        '<p class="form-status error">Gagal memuat daftar format. Muat ulang halaman.</p>';
      setStatus("Server API tidak merespons.", "error");
    }
  }

  init();
})();
