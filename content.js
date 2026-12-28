(function initializeGlassGrab() {
  if (window.__glassGrabReady) return;
  window.__glassGrabReady = true;
  const utils = globalThis.GlassGrabUtils;
  const contentHelpers = globalThis.TackContentHelpers;

  function isVisible(element) {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none" &&
      style.visibility !== "hidden" &&
      rect.width > 8 &&
      rect.height > 8 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < innerHeight &&
      rect.left < innerWidth;
  }

  function cleanHandle(value) {
    return String(value || "")
      .trim()
      .replace(/^@/, "")
      .replace(/[^\p{L}\p{N}._-]/gu, "")
      .slice(0, 64);
  }

  function findAuthor(video) {
    const container = video.closest("article") || video.closest('[data-testid="cellInnerDiv"]') || video.parentElement;
    if (!container) return "unknown";

    const xName = container.querySelector('[data-testid="User-Name"] a[href^="/"]');
    if (xName) {
      const handle = xName.getAttribute("href")?.split("/").filter(Boolean)[0];
      if (handle) return cleanHandle(handle);
    }

    const pageAuthor = contentHelpers.authorFromThreadsPostUrl(location.href);
    if (pageAuthor) return cleanHandle(pageAuthor);

    const threadLinks = [...container.querySelectorAll('a[href^="/@"], a[href^="/"]')];
    for (const link of threadLinks) {
      const part = link.getAttribute("href")?.split("/").filter(Boolean)[0];
      const handle = cleanHandle(part);
      if (handle && !["post", "search", "settings", "activity"].includes(handle.toLowerCase())) {
        return handle;
      }
    }

    return "unknown";
  }

  function findPostUrl(video) {
    const container = video.closest("article") || video.closest('[data-testid="cellInnerDiv"]') || video.parentElement;
    const links = [...(container?.querySelectorAll('a[href*="/status/"], a[href*="/post/"]') || [])];
    // On X the permalink is the timestamp link; other /status/ links may point at quoted posts.
    const link = links.find((candidate) => candidate.querySelector?.("time")) || links[0];
    if (!link) return location.href;
    try {
      return new URL(link.getAttribute("href"), location.origin).href;
    } catch {
      return location.href;
    }
  }

  function httpSources(video) {
    return [video.currentSrc, video.src, ...[...video.querySelectorAll("source")].map((node) => node.src)]
      .filter((url) => /^https?:/i.test(url || ""));
  }

  function videoContainer(video) {
    return video.closest("article") || video.closest('[data-testid="cellInnerDiv"]') || null;
  }

  // Match a visible <video> to the X API record describing the same media.
  // Never fall back to list position: the record list holds every video seen
  // since the page loaded, so a positional guess returns an unrelated video.
  function matchXRecord(video, poster, postUrl, apiRecords) {
    const posterId = utils.xMediaId(poster);
    if (posterId) {
      const byPoster = apiRecords.find((record) => utils.xMediaId(record.poster) === posterId || utils.xMediaId(record.url) === posterId);
      if (byPoster) return byPoster;
    }

    const statusId = utils.xStatusId(postUrl);
    if (!statusId) return null;
    const inPost = apiRecords
      .filter((record) => record.statusId === statusId)
      .sort((a, b) => (a.position || 0) - (b.position || 0));
    if (inPost.length <= 1) return inPost[0] || null;

    const container = videoContainer(video);
    const siblings = container ? [...container.querySelectorAll("video")] : [];
    const position = siblings.indexOf(video);
    return position >= 0 ? inPost[position] || null : null;
  }

  function xMediaRecords() {
    try {
      const raw = document.documentElement.getAttribute("data-glassgrab-x-media");
      const records = JSON.parse(raw || "[]");
      return Array.isArray(records) ? records : [];
    } catch {
      return [];
    }
  }

  // Nearest ancestor holding a Threads permalink, i.e. the post (or quoted post)
  // this video belongs to. The timestamp link is the post's own permalink.
  function threadsPost(video) {
    for (let node = video.parentElement; node && node !== document.body; node = node.parentElement) {
      const links = [...node.querySelectorAll('a[href*="/post/"]')];
      const link = links.find((candidate) => candidate.querySelector?.("time")) || links[0];
      if (link) return { container: node, url: new URL(link.getAttribute("href"), location.origin).href };
    }
    return { container: null, url: location.href };
  }

  function jsonScriptRecords(root) {
    const records = [];
    for (const script of root.querySelectorAll('script[type="application/json"]')) {
      const source = script.textContent || "";
      if (!source.includes("video_versions")) continue;
      try {
        records.push(...utils.extractThreadsMediaRecords(JSON.parse(source)));
      } catch {
        // Skip a script that is not plain JSON.
      }
    }
    return records;
  }

  function threadsCapturedRecords() {
    try {
      return JSON.parse(document.documentElement.getAttribute("data-glassgrab-threads-media") || "[]");
    } catch {
      return [];
    }
  }

  async function fetchThreadsPostRecords(postUrl) {
    try {
      // Threads embeds the media data only when the request asks for HTML.
      const response = await fetch(postUrl, {
        cache: "no-store",
        credentials: "include",
        headers: { Accept: "text/html" }
      });
      if (!response.ok) return [];
      return jsonScriptRecords(new DOMParser().parseFromString(await response.text(), "text/html"));
    } catch {
      return [];
    }
  }

  function scanThreadsVideos(records) {
    return [...document.querySelectorAll("video")]
      .filter(isVisible)
      .map((video, index) => {
        const post = threadsPost(video);
        const siblings = post.container
          ? [...post.container.querySelectorAll("video")].filter((other) => threadsPost(other).url === post.url)
          : [video];
        const record = utils.matchThreadsRecord(records, {
          postCode: utils.threadsPostCode(post.url),
          duration: video.duration,
          position: siblings.indexOf(video),
          videoCount: siblings.length
        });
        const sources = [...httpSources(video), record?.url].filter(Boolean);
        const rect = video.getBoundingClientRect();
        return {
          domIndex: index,
          author: cleanHandle(record?.author || contentHelpers.authorFromThreadsPostUrl(post.url)) || findAuthor(video),
          postUrl: post.url,
          poster: contentHelpers.findVideoPoster(video) || record?.poster || "",
          sources: [...new Set(sources)],
          hasBlobSource: /^blob:/i.test(video.currentSrc || video.src || ""),
          needsPageReload: !sources.length,
          duration: Number.isFinite(video.duration) ? video.duration : (record?.duration || 0),
          width: video.videoWidth || record?.width || Math.round(rect.width),
          height: video.videoHeight || record?.height || Math.round(rect.height),
          mediaType: "mp4"
        };
      });
  }

  async function threadsMedia() {
    const records = [...jsonScriptRecords(document), ...threadsCapturedRecords()];
    const items = scanThreadsVideos(records);
    const missing = [...new Set(items.filter((item) => item.needsPageReload && utils.threadsPostCode(item.postUrl)).map((item) => item.postUrl))];
    if (!missing.length) return items;
    const fetched = await Promise.all(missing.map(fetchThreadsPostRecords));
    return scanThreadsVideos([...records, ...fetched.flat()]);
  }

  function pinterestPinId() {
    return location.pathname.match(/\/pin\/(\d+)/i)?.[1] || "";
  }

  function decoratePinterestRecords(records) {
    return records.map((record, index) => ({
      ...record,
      domIndex: index,
      postUrl: location.href,
      sources: [record.url],
      hasBlobSource: false,
      needsPageReload: false
    }));
  }

  function pinterestMediaRecordsFromDocument() {
    const pinId = pinterestPinId();
    if (!pinId) return [];
    const records = [];
    const seen = new Set();
    for (const script of document.scripts) {
      const source = script.textContent || "";
      if (!source.includes(pinId) || !source.includes("__PWS_RELAY_REGISTER_COMPLETED_REQUEST__")) continue;
      for (const payload of contentHelpers.parsePinterestRelayPayloads(source)) {
        for (const record of contentHelpers.extractPinterestMedia(payload, pinId)) {
          if (seen.has(record.url)) continue;
          seen.add(record.url);
          records.push(record);
        }
      }
    }
    return decoratePinterestRecords(records);
  }

  async function pinterestMediaRecords() {
    const pinId = pinterestPinId();
    if (!pinId) return [];

    const embedded = pinterestMediaRecordsFromDocument();
    if (embedded.length) return embedded;

    try {
      const response = await fetch(location.href, {
        cache: "no-store",
        credentials: "include"
      });
      if (!response.ok) return [];
      const html = await response.text();
      return decoratePinterestRecords(contentHelpers.extractPinterestMediaFromHtml(html, pinId));
    } catch {
      return [];
    }
  }

  const serverRenderedRecords = new Map();

  // Records embedded in X's server-rendered HTML for the current URL (see
  // GlassGrabUtils.extractXMediaRecordsFromHtml). Cached per URL.
  async function xServerRenderedRecords() {
    const url = location.href;
    if (serverRenderedRecords.has(url)) return serverRenderedRecords.get(url);
    let records = [];
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "include" });
      if (response.ok) records = utils.extractXMediaRecordsFromHtml(await response.text());
    } catch {
      records = [];
    }
    serverRenderedRecords.set(url, records);
    return records;
  }

  function scanVisibleVideos(extraRecords = []) {
    const apiRecords = [...xMediaRecords(), ...extraRecords];
    return [...document.querySelectorAll("video")]
      .filter(isVisible)
      .map((video, index) => {
        const poster = contentHelpers.findVideoPoster(video);
        const postUrl = findPostUrl(video);
        const apiRecord = matchXRecord(video, poster, postUrl, apiRecords);
        const sources = [...httpSources(video), apiRecord?.url].filter((url) => /^https?:/i.test(url || ""));
        return {
          domIndex: index,
          author: findAuthor(video),
          postUrl,
          poster: poster || apiRecord?.poster || "",
          sources: [...new Set(sources)],
          hasBlobSource: /^blob:/i.test(video.currentSrc || video.src || ""),
          needsPageReload: /^blob:/i.test(video.currentSrc || video.src || "") && !apiRecord?.url,
          duration: Number.isFinite(video.duration) ? video.duration : (apiRecord?.duration || 0),
          width: video.videoWidth || apiRecord?.width || Math.round(video.getBoundingClientRect().width),
          height: video.videoHeight || apiRecord?.height || Math.round(video.getBoundingClientRect().height),
          mediaType: "mp4"
        };
      });
  }

  async function scanCurrentMedia() {
    if (pinterestPinId()) {
      // A Pinterest Pin page also renders autoplay ads and recommendations.
      // Only the structured payload for the Pin ID in the current URL is safe to return.
      return pinterestMediaRecords();
    }
    if (currentSite() === "Threads") return threadsMedia();
    const items = scanVisibleVideos();
    if (currentSite() !== "X" || !items.some((item) => item.needsPageReload)) return items;
    const embedded = await xServerRenderedRecords();
    return embedded.length ? scanVisibleVideos(embedded) : items;
  }

  function currentSite() {
    if (location.hostname.includes("pinterest")) return "Pinterest";
    if (location.hostname.includes("threads")) return "Threads";
    return "X";
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "SCAN_VISIBLE_VIDEOS") return false;
    scanCurrentMedia()
      .then((items) => sendResponse({
        ok: true,
        site: currentSite(),
        pageUrl: location.href,
        items
      }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "掃描失敗" }));
    return true;
  });
})();
