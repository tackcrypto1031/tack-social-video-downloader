(function installGlassGrabPageHook() {
  if (window.__glassGrabPageHookReady) return;
  window.__glassGrabPageHookReady = true;

  const utils = window.GlassGrabUtils;
  const records = new Map();
  const isThreads = /(?:^|\.)threads\.(?:com|net)$/i.test(location.hostname);
  const ATTRIBUTE = isThreads ? "data-glassgrab-threads-media" : "data-glassgrab-x-media";
  const MAX_RECORDS = 300;
  const extract = isThreads ? utils.extractThreadsMediaRecords : utils.extractXMediaRecords;
  const isApiUrl = isThreads ? utils.isThreadsApiUrl : utils.isXApiUrl;

  function publish(payload) {
    try {
      const found = extract(payload);
      for (const record of found) {
        records.delete(record.mediaKey);
        records.set(record.mediaKey, record);
      }
      while (records.size > MAX_RECORDS) records.delete(records.keys().next().value);
      if (found.length && document.documentElement) {
        document.documentElement.setAttribute(ATTRIBUTE, JSON.stringify([...records.values()]));
      }
    } catch {
      // Site payloads change often. A malformed response must never disturb the page.
    }
  }

  function inspectResponse(response, url) {
    if (!isApiUrl(url || response?.url)) return;
    response.clone().json().then(publish).catch(() => {});
  }

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === "function") {
    const wrappedFetch = async function fetch(...args) {
      const response = await nativeFetch.apply(this, args);
      inspectResponse(response, typeof args[0] === "string" ? args[0] : (args[0]?.url || args[0]?.href));
      return response;
    };
    Object.defineProperty(wrappedFetch, "toString", { value: () => nativeFetch.toString() });
    window.fetch = wrappedFetch;
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this.__glassGrabUrl = String(url || "");
    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function(...args) {
    if (isApiUrl(this.__glassGrabUrl)) {
      this.addEventListener("load", () => {
        try {
          if (this.responseType === "json") publish(this.response);
          else if (!this.responseType || this.responseType === "text") publish(JSON.parse(this.responseText));
        } catch {
          // Ignore non-JSON and inaccessible responses.
        }
      }, { once: true });
    }
    return nativeSend.apply(this, args);
  };
})();
