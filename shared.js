(function exposeGlassGrabUtils(root) {
  function dateStamp(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function sanitizeSegment(value, fallback = "unknown") {
    const cleaned = String(value || "")
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "")
      .replace(/[. ]+$/g, "")
      .trim();
    return (cleaned || fallback).slice(0, 80);
  }

  function sanitizeFolder(value) {
    return String(value || "")
      .split(/[\\/]+/)
      .map((part) => sanitizeSegment(part, ""))
      .filter(Boolean)
      .join("/");
  }

  function extensionFromUrl(url) {
    try {
      const match = new URL(url).pathname.match(/\.(mp4|m4v|mov|gif)$/i);
      return match ? match[1].toLowerCase() : "mp4";
    } catch {
      return "mp4";
    }
  }

  function filenameFor(video, index, videos, date = new Date()) {
    const author = sanitizeSegment(video.author);
    const previousMatches = videos
      .slice(0, index)
      .filter((item) => sanitizeSegment(item.author) === author)
      .length;
    const ordinal = previousMatches + 1;
    const suffix = ordinal > 1 ? `-${ordinal}` : "";
    return `${author} - ${dateStamp(date)}${suffix}.${extensionFromUrl(video.url)}`;
  }

  function resolutionScore(url) {
    const match = String(url).match(/(?:^|[/_])(\d{2,4})x(\d{2,4})(?:[/_.?]|$)/i);
    return match ? Number(match[1]) * Number(match[2]) : 0;
  }

  function variantKey(url) {
    try {
      const parsed = new URL(url);
      return `${parsed.hostname}${parsed.pathname}`
        .replace(/\/\d{2,4}x\d{2,4}\//g, "/{size}/")
        .replace(/\/vid\/[^/]+\/\d{2,4}x\d{2,4}\//g, "/vid/{codec}/{size}/")
        .replace(/([_-])\d{2,4}x\d{2,4}(?=[_.])/g, "$1{size}");
    } catch {
      return url;
    }
  }

  function isDownloadableMediaUrl(url) {
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) return false;
      const path = parsed.pathname.toLowerCase();
      if (/\.(?:m3u8|m4s|ts)$/.test(path)) return false;
      // Meta players request DASH tracks piecewise; such a URL is only a fragment.
      if (parsed.searchParams.has("bytestart") || parsed.searchParams.has("byteend")) return false;

      if (parsed.hostname.toLowerCase().endsWith("twimg.com")) {
        if (!/\.(?:mp4|m4v|mov)$/.test(path)) return false;
        if (path.includes("/aud/")) return false;
        if (/\/vid\/[^/]+\/\d+\/\d+\//.test(path)) return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  function bestCapturedVariants(items) {
    const groups = new Map();
    for (const item of items || []) {
      if (!isDownloadableMediaUrl(item.url)) continue;
      const key = variantKey(item.url);
      const existing = groups.get(key);
      if (!existing || resolutionScore(item.url) > resolutionScore(existing.url)) {
        groups.set(key, item);
      }
    }
    return [...groups.values()].sort((a, b) => b.capturedAt - a.capturedAt);
  }

  // Stable per-video identity shared by X posters, MP4 variants and HLS URLs, e.g.
  // pbs.twimg.com/amplify_video_thumb/<id>/img/a.jpg ↔ video.twimg.com/amplify_video/<id>/vid/.../b.mp4
  function xMediaId(url) {
    return String(url || "").match(/\/(?:amplify_video|ext_tw_video|tweet_video)(?:_thumb)?\/([^/.?#]+)/i)?.[1] || "";
  }

  function xStatusId(url) {
    return String(url || "").match(/\/status(?:es)?\/(\d+)/i)?.[1] || "";
  }

  // X API calls: legacy x.com/i/api/... and, since late 2026, api.x.com/graphql/...
  function isXApiUrl(url) {
    return /\/i\/api\/(?:graphql|2\/timeline)\/|\/\/api\.(?:x|twitter)\.com\/(?:graphql|1\.1|2)\//i.test(String(url || ""));
  }

  function extractXMediaRecords(payload) {
    const records = new Map();
    const visited = new WeakSet();

    function visit(value) {
      if (!value || typeof value !== "object" || visited.has(value)) return;
      visited.add(value);

      const variants = value.video_info?.variants;
      if (Array.isArray(variants)) {
        const progressive = variants
          .filter((variant) => variant?.content_type === "video/mp4" && /^https?:/i.test(variant.url || ""))
          .sort((a, b) => (Number(b.bitrate) || resolutionScore(b.url)) - (Number(a.bitrate) || resolutionScore(a.url)))[0];

        if (progressive) {
          const size = value.original_info || {};
          const key = value.media_key || value.id_str || value.media_url_https || progressive.url;
          records.set(key, {
            mediaKey: String(key),
            url: progressive.url,
            poster: value.media_url_https || value.media_url || "",
            statusId: xStatusId(value.expanded_url),
            position: Number(String(value.expanded_url || "").match(/\/(?:video|photo)\/(\d+)/i)?.[1]) || 0,
            duration: Math.round(Number(value.video_info.duration_millis) || 0) / 1000,
            width: Number(size.width) || 0,
            height: Number(size.height) || 0
          });
        }
      }

      for (const child of Object.values(value)) visit(child);
    }

    visit(payload);
    return [...records.values()];
  }

  // Threads: every post links to /@author/post/<code>; API media carry that code.
  function threadsPostCode(url) {
    return String(url || "").match(/\/post\/([A-Za-z0-9_-]+)/)?.[1] || "";
  }

  function isThreadsApiUrl(url) {
    try {
      const parsed = new URL(String(url || ""), "https://www.threads.com");
      return /(?:^|\.)threads\.(?:com|net)$/i.test(parsed.hostname) && /^\/(?:api\/)?graphql(?:\/|$)/i.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function dashDuration(manifest) {
    const match = String(manifest || "").match(/mediaPresentationDuration="PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?"/);
    return match ? (Number(match[1]) || 0) * 3600 + (Number(match[2]) || 0) * 60 + (Number(match[3]) || 0) : 0;
  }

  // Threads plays DASH: separate audio and video tracks fetched in byte ranges.
  // video_versions holds the complete MP4 with sound. Carousel items are filed
  // under the code of the post that contains them, which is what the page links to.
  function extractThreadsMediaRecords(payload) {
    const records = new Map();

    function add(media, post, position) {
      const url = (media?.video_versions || []).map((version) => version?.url).find((value) => /^https?:/i.test(value || ""));
      if (!url) return;
      const key = `${post.code}:${position}`;
      records.set(key, {
        mediaKey: key,
        postCode: post.code,
        position,
        url,
        author: post.user?.username || "",
        poster: media.image_versions2?.candidates?.[0]?.url || "",
        duration: dashDuration(media.video_dash_manifest),
        width: Number(media.original_width) || 0,
        height: Number(media.original_height) || 0
      });
    }

    function visit(value) {
      if (!value || typeof value !== "object") return;
      const carousel = Array.isArray(value.carousel_media) ? value.carousel_media : [];
      if (typeof value.code === "string" && value.code) {
        if (carousel.length) carousel.forEach((media, index) => add(media, value, index));
        else add(value, value, 0);
      }
      for (const [key, child] of Object.entries(value)) {
        if (key !== "carousel_media") visit(child);
      }
    }

    visit(payload);
    return [...records.values()];
  }

  // Pick the record for one <video> of a post. With several videos in the post,
  // identify it by duration; use DOM order only when every video is in the DOM.
  function matchThreadsRecord(records, { postCode, duration = 0, position = -1, videoCount = 0 }) {
    if (!postCode) return null;
    const byKey = new Map(records.filter((record) => record.postCode === postCode).map((record) => [record.mediaKey, record]));
    const inPost = [...byKey.values()].sort((a, b) => a.position - b.position);
    if (inPost.length <= 1) return inPost[0] || null;
    const sameLength = Number.isFinite(duration) && duration > 0
      ? inPost.filter((record) => record.duration && Math.abs(record.duration - duration) < 0.3)
      : [];
    if (sameLength.length === 1) return sameLength[0];
    return videoCount === inPost.length ? inPost[position] || null : null;
  }

  function mergeVideos(visible, captured) {
    const networkItems = bestCapturedVariants(captured);
    const usedUrls = new Set();
    const merged = [];

    for (let index = 0; index < visible.length; index += 1) {
      const item = visible[index];
      const direct = [...item.sources]
        .filter(isDownloadableMediaUrl)
        .sort((a, b) => resolutionScore(b) - resolutionScore(a))[0];
      // Only reuse a captured network URL when it is provably the same media.
      // Without a shared media ID, a capture may be another video or just one
      // DASH track, so the item is dropped and the panel asks for a reload.
      const itemIds = new Set([item.poster, ...item.sources].map(xMediaId).filter(Boolean));
      const network = networkItems.find((candidate) =>
        !usedUrls.has(candidate.url) && itemIds.has(xMediaId(candidate.url)));
      const url = direct || network?.url || "";
      if (!url) continue;
      usedUrls.add(url);
      merged.push({ ...item, url, mediaType: item.mediaType === "gif" ? "gif" : "mp4" });
    }

    const unique = [];
    const seen = new Set();
    for (const video of merged) {
      const key = variantKey(video.url);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(video);
    }
    return unique;
  }

  // Index of the "}" closing the JSON object that opens at `start`, or -1.
  function matchingBrace(text, start, limit) {
    let depth = 0;
    let inString = false;
    for (let index = start; index < text.length && index < limit; index += 1) {
      const char = text[index];
      if (inString) {
        if (char === "\\") index += 1;
        else if (char === '"') inString = false;
      } else if (char === '"') {
        inString = true;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0) return index;
      }
    }
    return -1;
  }

  // X now server-renders pages (TanStack Start). On a direct page load the post
  // data arrives inside <script data-tsr-stream-part> tags as escaped JSON, never
  // through fetch/XHR, and those scripts delete themselves after hydration.
  // Pull every media object holding "video_info" out of that HTML.
  function extractXMediaRecordsFromHtml(html) {
    const source = String(html || "");
    const decoded = source
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\(["\\/])/g, "$1");
    const records = new Map();

    for (const text of [decoded, source]) {
      const marker = '"video_info":';
      for (let position = text.indexOf(marker); position >= 0; position = text.indexOf(marker, position + marker.length)) {
        // Walk outward through enclosing "{" until one parses as the media object.
        let open = position;
        for (let attempt = 0; attempt < 40; attempt += 1) {
          open = text.lastIndexOf("{", open - 1);
          if (open < 0 || position - open > 20000) break;
          const close = matchingBrace(text, open, position + 200000);
          if (close < position) continue;
          try {
            const media = JSON.parse(text.slice(open, close + 1));
            if (!media?.video_info) continue;
            for (const record of extractXMediaRecords(media)) records.set(record.mediaKey, record);
            break;
          } catch {
            // Not a JSON object boundary; keep walking outward.
          }
        }
      }
      if (records.size) break;
    }
    return [...records.values()];
  }

  const api = Object.freeze({
    dateStamp,
    sanitizeSegment,
    sanitizeFolder,
    extensionFromUrl,
    filenameFor,
    resolutionScore,
    variantKey,
    isDownloadableMediaUrl,
    bestCapturedVariants,
    xMediaId,
    xStatusId,
    extractXMediaRecords,
    extractXMediaRecordsFromHtml,
    isXApiUrl,
    threadsPostCode,
    isThreadsApiUrl,
    extractThreadsMediaRecords,
    matchThreadsRecord,
    mergeVideos
  });

  root.GlassGrabUtils = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
