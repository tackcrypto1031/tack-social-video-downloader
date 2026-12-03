const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const helpers = require("../content-helpers.js");

test("Pinterest scans only the current Pin and never falls back to a visible ad", async () => {
  const pinId = "677510337664047938";
  const targetUrl = "https://i.pinimg.com/originals/2b/93/c2/current-pin.gif";
  const targetPayload = {
    data: {
      pin: {
        entityId: pinId,
        embed: { type: "gif", src: targetUrl },
        images_736x: { url: "https://i.pinimg.com/736x/2b/93/c2/current-pin.jpg", width: 500, height: 306 },
        pinner: { username: "MidySun" }
      }
    }
  };
  const fetchedHtml = `<script>window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("query", ${JSON.stringify(targetPayload)});</script>`;
  const adVideo = {
    currentSrc: "blob:https://www.pinterest.com/advertisement",
    src: "blob:https://www.pinterest.com/advertisement",
    duration: 31,
    videoWidth: 266,
    videoHeight: 472,
    parentElement: null,
    closest: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 1600, top: 100, right: 1900, bottom: 650, width: 300, height: 550 })
  };

  let listener;
  let fetchCount = 0;
  const context = {
    window: {},
    GlassGrabUtils: {},
    TackContentHelpers: helpers,
    location: {
      href: `https://www.pinterest.com/pin/${pinId}/`,
      hostname: "www.pinterest.com",
      origin: "https://www.pinterest.com",
      pathname: `/pin/${pinId}/`
    },
    document: {
      scripts: [],
      documentElement: { getAttribute: () => null },
      querySelectorAll: (selector) => selector === "video" ? [adVideo] : []
    },
    fetch: async () => {
      fetchCount += 1;
      return { ok: true, text: async () => fetchedHtml };
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(callback) { listener = callback; }
        }
      }
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    innerHeight: 900,
    innerWidth: 2000,
    URL,
    console,
    setTimeout,
    clearTimeout
  };
  context.globalThis = context;

  const source = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
  vm.runInNewContext(source, context, { filename: "content.js" });

  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("scan response timed out")), 1000);
    listener({ type: "SCAN_VISIBLE_VIDEOS" }, {}, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });

  assert.equal(fetchCount, 1);
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].sources[0], targetUrl);
  assert.equal(result.items[0].author, "MidySun");
  assert.equal(result.items[0].mediaType, "gif");
  assert.doesNotMatch(JSON.stringify(result.items), /advertisement/);
});

function runXScan({ records, videos, href = "https://x.com/home" }) {
  const utils = require("../shared.js");
  let listener;
  const context = {
    window: {},
    GlassGrabUtils: utils,
    TackContentHelpers: helpers,
    location: { href, hostname: "x.com", origin: "https://x.com", pathname: new URL(href).pathname },
    document: {
      scripts: [],
      documentElement: { getAttribute: () => JSON.stringify(records) },
      querySelectorAll: (selector) => selector === "video" ? videos : []
    },
    chrome: { runtime: { onMessage: { addListener(callback) { listener = callback; } } } },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    innerHeight: 900,
    innerWidth: 1600,
    URL,
    console,
    setTimeout,
    clearTimeout
  };
  context.globalThis = context;
  const source = fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8");
  vm.runInNewContext(source, context, { filename: "content.js" });
  return new Promise((resolve) => listener({ type: "SCAN_VISIBLE_VIDEOS" }, {}, resolve));
}

function fakeXVideo({ poster = "", statusHref = "" }) {
  const link = statusHref
    ? { getAttribute: () => statusHref, querySelector: (selector) => selector === "time" ? {} : null }
    : null;
  const article = {
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector.includes("/status/")) return link ? [link] : [];
      if (selector === "video") return [video];
      return [];
    }
  };
  const video = {
    poster,
    currentSrc: "blob:https://x.com/stream",
    src: "blob:https://x.com/stream",
    duration: 10,
    videoWidth: 720,
    videoHeight: 1280,
    parentElement: null,
    getAttribute: () => poster,
    closest: (selector) => selector === "article" ? article : null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600 })
  };
  return video;
}

const earlierRecord = {
  mediaKey: "7_111",
  url: "https://video.twimg.com/amplify_video/111/vid/avc1/720x1280/earlier.mp4",
  poster: "https://pbs.twimg.com/amplify_video_thumb/111/img/earlier.jpg",
  statusId: "9001"
};
const targetRecord = {
  mediaKey: "7_222",
  url: "https://video.twimg.com/ext_tw_video/222/pu/vid/avc1/720x1280/target.mp4",
  poster: "https://pbs.twimg.com/ext_tw_video_thumb/222/pu/img/target.jpg",
  statusId: "9002"
};

test("X scan never pairs a visible video with an unrelated earlier API record", async () => {
  const video = fakeXVideo({ poster: "https://pbs.twimg.com/amplify_video_thumb/333/img/other.jpg" });
  const result = await runXScan({ records: [earlierRecord, targetRecord], videos: [video] });
  assert.equal(result.items.length, 1);
  assert.deepEqual([...result.items[0].sources], []);
  assert.equal(result.items[0].needsPageReload, true);
});

test("X scan matches the visible video by poster media ID", async () => {
  const video = fakeXVideo({ poster: targetRecord.poster });
  const result = await runXScan({ records: [earlierRecord, targetRecord], videos: [video] });
  assert.deepEqual([...result.items[0].sources], [targetRecord.url]);
});

test("X scan falls back to the post status ID when the poster is unavailable", async () => {
  const video = fakeXVideo({ statusHref: "/someone/status/9002" });
  const result = await runXScan({ records: [earlierRecord, targetRecord], videos: [video] });
  assert.deepEqual([...result.items[0].sources], [targetRecord.url]);
  assert.equal(result.items[0].postUrl, "https://x.com/someone/status/9002");
});
