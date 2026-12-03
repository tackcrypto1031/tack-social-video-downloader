(function installGlassGrabPageHook() {
  if (window.__glassGrabPageHookReady) return;
  window.__glassGrabPageHookReady = true;

  const utils = window.GlassGrabUtils;
  const records = new Map();
  const ATTRIBUTE = "data-glassgrab-x-media";

  function publish(payload) {
    try {
      for (const record of utils.extractXMediaRecords(payload)) {
        records.set(record.mediaKey, record);
      }
      if (records.size && document.documentElement) {
        document.documentElement.setAttribute(ATTRIBUTE, JSON.stringify([...records.values()]));
      }
    } catch {
      // X payloads change often. A malformed response must never disturb the page.
    }
  }

  function inspectResponse(response, url) {
    if (!utils.isXApiUrl(url || response?.url)) return;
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
    if (utils.isXApiUrl(this.__glassGrabUrl)) {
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
