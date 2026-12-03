const state = {
  tabId: null,
  site: "",
  videos: [],
  mediaFilter: "all",
  settings: {
    theme: "dark"
  },
  directoryHandle: null,
  toastTimer: null
};

const utils = globalThis.GlassGrabUtils;
const theme = globalThis.GlassGrabTheme;
const pixelEffects = globalThis.GlassGrabPixelEffects;
const directoryStore = globalThis.TackDirectoryStore;
const extensionVersion = chrome.runtime.getManifest().version;

const elements = {
  content: document.querySelector("#content"),
  resultCount: document.querySelector("#resultCount"),
  siteLabel: document.querySelector("#siteLabel"),
  scanButton: document.querySelector("#scanButton"),
  scanButtonLabel: document.querySelector("#scanButtonLabel"),
  mediaFilters: document.querySelector("#mediaFilters"),
  allFilterCount: document.querySelector("#allFilterCount"),
  gifFilterCount: document.querySelector("#gifFilterCount"),
  mp4FilterCount: document.querySelector("#mp4FilterCount"),
  themeButton: document.querySelector("#themeButton"),
  settingsButton: document.querySelector("#settingsButton"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  settingsSheet: document.querySelector("#settingsSheet"),
  scrim: document.querySelector("#scrim"),
  folderName: document.querySelector("#folderName"),
  folderStatus: document.querySelector("#folderStatus"),
  chooseFolderButton: document.querySelector("#chooseFolderButton"),
  doneSettingsButton: document.querySelector("#doneSettingsButton"),
  filenameExample: document.querySelector("#filenameExample"),
  downloadBar: document.querySelector("#downloadBar"),
  downloadSummary: document.querySelector("#downloadSummary"),
  downloadAllButton: document.querySelector("#downloadAllButton"),
  toast: document.querySelector("#toast")
};

function chromeCall(fn, ...args) {
  return new Promise((resolve, reject) => {
    fn(...args, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
}

function filenameFor(video, index) {
  return utils.filenameFor(video, index, state.videos);
}

function mergeVideos(visible, captured) {
  const networkItems = utils.bestCapturedVariants(captured);
  const usedUrls = new Set();
  const merged = [];

  for (let index = 0; index < visible.length; index += 1) {
    const item = visible[index];
    const direct = [...item.sources]
      .filter(utils.isDownloadableMediaUrl)
      .sort((a, b) => utils.resolutionScore(b) - utils.resolutionScore(a))[0];
    // Only reuse a captured network URL when it is provably the same media.
    // X captures carry a media ID; picking "the most recent unused capture"
    // otherwise hands every card whatever video played last.
    const itemIds = new Set([item.poster, ...item.sources].map(utils.xMediaId).filter(Boolean));
    const network = networkItems.find((candidate) => {
      if (usedUrls.has(candidate.url)) return false;
      const candidateId = utils.xMediaId(candidate.url);
      if (itemIds.size) return itemIds.has(candidateId);
      return !candidateId;
    });
    const url = direct || network?.url || "";
    if (!url) continue;
    usedUrls.add(url);
    merged.push({ ...item, url, mediaType: item.mediaType === "gif" ? "gif" : "mp4" });
  }

  const unique = [];
  const seen = new Set();
  for (const video of merged) {
    const key = utils.variantKey(video.url);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(video);
  }
  return unique;
}

function formatDuration(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return "影片";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function videoCard(video, index) {
  const dimensions = video.width && video.height ? `${video.width} × ${video.height}` : "已擷取媒體來源";
  const format = video.mediaType === "gif" ? "GIF" : "MP4";
  const preview = video.poster
    ? `<img src="${escapeHtml(video.poster)}" alt="${escapeHtml(video.author)} 的影片預覽" />`
    : `<div class="preview-placeholder" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10-6.5L8 5.5Z"/></svg></div>`;

  return `
    <article class="video-card" style="animation-delay:${Math.min(index * 45, 180)}ms">
      <div class="preview">
        ${preview}
        <span class="format-chip">${format}</span>
        ${video.mediaType === "gif" ? "" : `<span class="duration-chip">${escapeHtml(formatDuration(video.duration))}</span>`}
      </div>
      <div class="video-info">
        <strong class="author">@${escapeHtml(video.author || "unknown")}</strong>
        <span class="meta">${escapeHtml(dimensions)}</span>
        <span class="filename" title="${escapeHtml(filenameFor(video, index))}">${escapeHtml(filenameFor(video, index))}</span>
        <button class="download-button" type="button" data-download-index="${index}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"/></svg>
          下載${video.mediaType === "gif" ? " GIF" : "影片"}
        </button>
      </div>
    </article>`;
}

function setContent(html) {
  pixelEffects.clear(elements.content);
  elements.content.innerHTML = html;
  pixelEffects.attachAll(elements.content);
}

function isSupportedPageUrl(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return ["threads.com", "threads.net", "x.com", "twitter.com", "pinterest.com"]
      .some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function filteredVideoEntries() {
  return state.videos
    .map((video, index) => ({ video, index }))
    .filter(({ video }) => state.mediaFilter === "all" || video.mediaType === state.mediaFilter);
}

function updateMediaFilters() {
  const gifCount = state.videos.filter((video) => video.mediaType === "gif").length;
  const mp4Count = state.videos.filter((video) => video.mediaType === "mp4").length;
  elements.allFilterCount.textContent = String(state.videos.length);
  elements.gifFilterCount.textContent = String(gifCount);
  elements.mp4FilterCount.textContent = String(mp4Count);
  elements.mediaFilters.hidden = state.videos.length === 0;
  elements.mediaFilters.querySelectorAll("[data-media-filter]").forEach((button) => {
    const active = button.dataset.mediaFilter === state.mediaFilter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderVideos() {
  const count = state.videos.length;
  const entries = filteredVideoEntries();
  const filterLabel = state.mediaFilter === "all" ? "媒體" : state.mediaFilter.toUpperCase();
  elements.resultCount.textContent = count ? (state.mediaFilter === "all" ? `找到 ${count} 個媒體` : `${filterLabel} ${entries.length} 個`) : "沒有找到媒體";
  elements.downloadSummary.textContent = `${entries.length} 個${filterLabel}`;
  elements.downloadBar.classList.toggle("is-hidden", entries.length === 0);
  updateMediaFilters();

  if (!count) {
    setContent(`
      <div class="empty-state">
        <div class="scanner" aria-hidden="true"><span></span></div>
        <strong>這個畫面暫時沒有影片</strong>
        <p>請將影片捲到目前視窗內並播放一下，再按「掃描」。X 的影片若尚未載入，重新整理頁面後即可讓工具記錄媒體來源。</p>
      </div>`);
    return;
  }

  if (!entries.length) {
    setContent(`
      <div class="empty-state">
        <div class="idle-scan-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="3"/></svg></div>
        <strong>目前沒有 ${filterLabel}</strong>
        <p>切換到其他分類，或重新掃描目前畫面。</p>
      </div>`);
    return;
  }

  setContent(`<div class="video-list">${entries.map(({ video, index }) => videoCard(video, index)).join("")}</div>`);
  elements.content.querySelectorAll("[data-download-index]").forEach((button) => {
    button.addEventListener("click", () => downloadOne(Number(button.dataset.downloadIndex), button));
  });
}

function renderError(message) {
  elements.mediaFilters.hidden = true;
  elements.resultCount.textContent = "無法掃描";
  elements.downloadBar.classList.add("is-hidden");
  setContent(`
    <div class="error-state">
      <div class="scanner" aria-hidden="true"><span></span></div>
      <strong>目前頁面無法使用</strong>
      <p>${escapeHtml(message)}</p>
    </div>`);
}

function showLoading() {
  state.mediaFilter = "all";
  elements.mediaFilters.hidden = true;
  elements.scanButton.classList.add("is-spinning");
  elements.scanButton.disabled = true;
  elements.scanButtonLabel.textContent = "掃描中";
  elements.resultCount.textContent = "掃描中…";
  elements.downloadBar.classList.add("is-hidden");
  setContent(`
    <div class="loading-state">
      <div class="scanner" aria-hidden="true"><span></span></div>
      <strong>正在辨識畫面中的影片</strong>
      <p>會比對貼文作者與已載入的媒體來源</p>
    </div>`);
}

function renderIdle() {
  state.videos = [];
  state.mediaFilter = "all";
  elements.mediaFilters.hidden = true;
  elements.siteLabel.textContent = `等待掃描 · v${extensionVersion}`;
  elements.resultCount.textContent = "尚未掃描";
  elements.downloadBar.classList.add("is-hidden");
  setContent(`
    <div class="idle-state">
      <div class="idle-scan-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="3"/></svg>
      </div>
      <strong>準備擷取目前畫面</strong>
      <p>將影片捲到視窗內，再按上方「掃描」開始辨識。</p>
    </div>`);
}

async function requestPageScan(tabId) {
  try {
    return await chromeCall(chrome.tabs.sendMessage, tabId, { type: "SCAN_VISIBLE_VIDEOS" });
  } catch (error) {
    if (!String(error.message).includes("Receiving end does not exist")) throw error;
    await chromeCall(chrome.scripting.executeScript, {
      target: { tabId },
      files: ["shared.js", "content-helpers.js", "content.js"]
    });
    return chromeCall(chrome.tabs.sendMessage, tabId, { type: "SCAN_VISIBLE_VIDEOS" });
  }
}

async function scan() {
  showLoading();
  try {
    const [tab] = await chromeCall(chrome.tabs.query, { active: true, currentWindow: true });
    if (!tab?.id || !isSupportedPageUrl(tab.url || "")) {
      throw new Error("請先開啟 Threads、X 或 Pinterest，並將要下載的媒體捲到畫面中。");
    }

    state.tabId = tab.id;
    const [pageResult, networkResult] = await Promise.all([
      requestPageScan(tab.id),
      chromeCall(chrome.runtime.sendMessage, { type: "GET_CAPTURED_MEDIA", tabId: tab.id })
    ]);

    if (!pageResult?.ok) throw new Error("無法讀取目前頁面，請重新整理後再試一次。");
    state.site = pageResult.site;
    const capturedItems = pageResult.site === "Pinterest" ? [] : (networkResult?.items || []);
    state.videos = mergeVideos(pageResult.items || [], capturedItems);
    elements.siteLabel.textContent = `${state.site} · v${extensionVersion} · 僅讀取目前畫面`;
    renderVideos();
    if (!state.videos.length && (pageResult.items || []).some((item) => item.needsPageReload)) {
      setContent(`
        <div class="empty-state">
          <div class="scanner" aria-hidden="true"><span></span></div>
          <strong>需要重新載入這篇貼文</strong>
          <p>X 使用分段串流播放。更新擴充功能後請重新整理這個分頁，讓塔克小工具取得完整、有聲音的最高畫質 MP4。</p>
        </div>`);
    }
  } catch (error) {
    const needsReload = String(error.message).includes("Receiving end does not exist");
    renderError(needsReload ? "擴充功能剛安裝完成，請重新整理這個分頁後再試一次。" : error.message);
  } finally {
    elements.scanButton.classList.remove("is-spinning");
    elements.scanButton.disabled = false;
    elements.scanButtonLabel.textContent = "掃描";
  }
}

async function chooseDownloadDirectory() {
  const handle = await directoryStore.pickDirectory(state.directoryHandle);
  state.directoryHandle = handle;
  await refreshFolderStatus();
  return handle;
}

async function ensureDownloadDirectory() {
  if (!directoryStore.isSupported()) return null;
  if (!state.directoryHandle) return chooseDownloadDirectory();
  if (!(await directoryStore.ensureWritePermission(state.directoryHandle, true))) {
    throw new Error("未取得所選資料夾的寫入權限");
  }
  await refreshFolderStatus();
  return state.directoryHandle;
}

async function downloadOne(index, button, selectedDirectory = undefined) {
  const video = state.videos[index];
  if (!video) return false;
  const original = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.textContent = "準備中…";
  }

  try {
    if (directoryStore.isSupported() && state.directoryHandle) {
      const directory = selectedDirectory || await ensureDownloadDirectory();
      const result = await directoryStore.saveUrl(directory, video.url, filenameFor(video, index));
      showToast(`已儲存至 ${result.directoryName} / ${result.filename}`);
    } else {
      const result = await chromeCall(chrome.runtime.sendMessage, {
        type: "DOWNLOAD_MEDIA",
        url: video.url,
        filename: filenameFor(video, index),
        saveAs: false
      });
      if (!result?.ok) throw new Error(result?.error || "下載失敗");
      showToast(`已開始下載 ${filenameFor(video, index)}`);
    }
    return true;
  } catch (error) {
    if (error?.name === "AbortError") {
      showToast("已取消選擇資料夾");
      return false;
    }
    showToast(`下載失敗：${error.message}`);
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = original;
    }
  }
}

async function downloadAll() {
  elements.downloadAllButton.disabled = true;
  const original = elements.downloadAllButton.innerHTML;
  elements.downloadAllButton.textContent = "準備下載…";
  let completed = 0;
  let selectedDirectory;
  try {
    if (directoryStore.isSupported() && state.directoryHandle) selectedDirectory = await ensureDownloadDirectory();
    const indexes = filteredVideoEntries().map(({ index }) => index);
    for (const index of indexes) {
      if (await downloadOne(index, undefined, selectedDirectory)) completed += 1;
    }
  } catch (error) {
    showToast(error?.name === "AbortError" ? "已取消選擇資料夾" : `下載失敗：${error.message}`);
  }
  elements.downloadAllButton.disabled = false;
  elements.downloadAllButton.innerHTML = original;
  showToast(`已送出 ${completed} / ${filteredVideoEntries().length} 個媒體`);
}

function applyTheme(theme) {
  state.settings.theme = globalThis.GlassGrabTheme.applyTheme(
    document.documentElement,
    elements.themeButton,
    theme
  );
  pixelEffects.refreshAll();
}

function openSettings() {
  refreshFolderStatus();
  elements.filenameExample.textContent = `tack1031 - ${utils.dateStamp()}.mp4`;
  elements.scrim.hidden = false;
  requestAnimationFrame(() => {
    elements.scrim.classList.add("is-visible");
    elements.settingsSheet.classList.add("is-open");
  });
  elements.settingsSheet.setAttribute("aria-hidden", "false");
  elements.chooseFolderButton.focus();
}

function closeSettings() {
  elements.scrim.classList.remove("is-visible");
  elements.settingsSheet.classList.remove("is-open");
  elements.settingsSheet.setAttribute("aria-hidden", "true");
  setTimeout(() => { elements.scrim.hidden = true; }, 240);
}

function updateFolderDisplay(permission = "prompt") {
  if (!directoryStore.isSupported()) {
    elements.folderName.textContent = "無法直接選擇資料夾";
    elements.folderStatus.textContent = "下載時將改用 Chrome 另存視窗";
    elements.chooseFolderButton.disabled = true;
    return;
  }

  elements.chooseFolderButton.disabled = false;
  if (!state.directoryHandle) {
    elements.folderName.textContent = "Chrome 預設下載資料夾";
    elements.folderStatus.textContent = "通常是 Downloads；不需要額外磁碟權限";
    return;
  }

  elements.folderName.textContent = state.directoryHandle.name;
  elements.folderStatus.textContent = permission === "granted" ? "已取得寫入權限" : "已記住；下載時可能需要重新確認";
}

async function refreshFolderStatus() {
  let permission = "prompt";
  try {
    if (state.directoryHandle) permission = await directoryStore.permissionState(state.directoryHandle);
  } catch {}
  updateFolderDisplay(permission);
}

function showToast(message) {
  clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  state.toastTimer = setTimeout(() => elements.toast.classList.remove("is-visible"), 2400);
}

async function initialize() {
  const localTheme = localStorage.getItem("tack-social-video-theme");
  applyTheme(theme.normalizeTheme(localTheme || document.documentElement.dataset.theme, "dark"));

  let saved = {};
  try {
    saved = await chromeCall(chrome.storage.sync.get, ["theme"]);
  } catch {
    // The panel remains fully usable with local defaults if sync storage is unavailable.
  }
  state.settings = {
    theme: theme.normalizeTheme(saved.theme || localTheme, "dark")
  };
  try {
    state.directoryHandle = await directoryStore.getStoredDirectory();
  } catch {
    state.directoryHandle = null;
  }
  applyTheme(state.settings.theme);
  await refreshFolderStatus();
  renderIdle();
}

elements.scanButton.addEventListener("click", scan);
elements.mediaFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-media-filter]");
  if (!button) return;
  state.mediaFilter = button.dataset.mediaFilter;
  renderVideos();
});
elements.themeButton.addEventListener("click", async () => {
  const next = theme.nextTheme(document.documentElement.dataset.theme);
  applyTheme(next);
  localStorage.setItem("tack-social-video-theme", next);
  try {
    await chromeCall(chrome.storage.sync.set, { theme: next });
  } catch {
    showToast("主題已切換；同步設定暫時無法儲存");
  }
});
elements.settingsButton.addEventListener("click", openSettings);
elements.closeSettingsButton.addEventListener("click", closeSettings);
elements.scrim.addEventListener("click", closeSettings);
elements.chooseFolderButton.addEventListener("click", async () => {
  const original = elements.chooseFolderButton.innerHTML;
  elements.chooseFolderButton.disabled = true;
  elements.chooseFolderButton.textContent = "正在開啟…";
  try {
    const handle = await chooseDownloadDirectory();
    showToast(`下載資料夾已設為 ${handle.name}`);
  } catch (error) {
    if (error?.name !== "AbortError") showToast(`無法選擇資料夾：${error.message}`);
  } finally {
    elements.chooseFolderButton.disabled = false;
    elements.chooseFolderButton.innerHTML = original;
  }
});
elements.doneSettingsButton.addEventListener("click", closeSettings);
elements.downloadAllButton.addEventListener("click", downloadAll);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && elements.settingsSheet.classList.contains("is-open")) closeSettings();
});

initialize();
