const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const utils = require("../shared.js");

test("builds the requested filename and only numbers repeated authors", () => {
  const date = new Date(2026, 7, 20);
  const videos = [
    { author: "tack1031", url: "https://video.example/a.mp4" },
    { author: "another", url: "https://video.example/b.mp4" },
    { author: "tack1031", url: "https://video.example/c.mp4" }
  ];

  assert.equal(utils.filenameFor(videos[0], 0, videos, date), "tack1031 - 2026-08-20.mp4");
  assert.equal(utils.filenameFor(videos[1], 1, videos, date), "another - 2026-08-20.mp4");
  assert.equal(utils.filenameFor(videos[2], 2, videos, date), "tack1031 - 2026-08-20-2.mp4");
});

test("preserves a Pinterest GIF extension in the generated filename", () => {
  const video = { author: "tacklin1031", url: "https://i.pinimg.com/originals/example.gif" };
  assert.equal(
    utils.filenameFor(video, 0, [video], new Date(2026, 7, 20)),
    "tacklin1031 - 2026-08-20.gif"
  );
});

test("sanitizes paths before passing them to Chrome downloads", () => {
  assert.equal(utils.sanitizeFolder("  Glass:Grab\\Threads/Today?  "), "GlassGrab/Threads/Today");
  assert.equal(utils.sanitizeSegment("bad<name>. "), "badname");
});

test("keeps the highest resolution URL for an X video variant", () => {
  const variants = [
    { url: "https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/320x568/clip.mp4", capturedAt: 1 },
    { url: "https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/720x1280/clip.mp4", capturedAt: 2 }
  ];
  const result = utils.bestCapturedVariants(variants);
  assert.equal(result.length, 1);
  assert.match(result[0].url, /720x1280/);
});

test("extracts the complete highest-quality MP4 from an X API video payload", () => {
  const payload = {
    data: {
      tweetResult: {
        result: {
          legacy: {
            extended_entities: {
              media: [{
                media_key: "13_2089896748969787392",
                media_url_https: "https://pbs.twimg.com/amplify_video_thumb/2089896748969787392/img/preview.jpg",
                original_info: { width: 1440, height: 1366 },
                video_info: {
                  duration_millis: 21386,
                  variants: [
                    { content_type: "application/x-mpegURL", url: "https://video.twimg.com/amplify_video/2089896748969787392/pl/master.m3u8" },
                    { bitrate: 2176000, content_type: "video/mp4", url: "https://video.twimg.com/amplify_video/2089896748969787392/vid/avc1/758x720/medium.mp4" },
                    { bitrate: 10368000, content_type: "video/mp4", url: "https://video.twimg.com/amplify_video/2089896748969787392/vid/avc1/1440x1366/high.mp4" }
                  ]
                }
              }]
            }
          }
        }
      }
    }
  };

  const records = utils.extractXMediaRecords(payload);
  assert.equal(records.length, 1);
  assert.equal(records[0].url, "https://video.twimg.com/amplify_video/2089896748969787392/vid/avc1/1440x1366/high.mp4");
  assert.equal(records[0].poster, "https://pbs.twimg.com/amplify_video_thumb/2089896748969787392/img/preview.jpg");
  assert.equal(records[0].duration, 21.386);
  assert.deepEqual([records[0].width, records[0].height], [1440, 1366]);
});

test("never offers X HLS audio or fragmented MP4 segments as downloadable videos", () => {
  const items = [
    { url: "https://video.twimg.com/amplify_video/2089896748969787392/aud/mp4a/12000/15000/128000/audio.m4s", capturedAt: 30 },
    { url: "https://video.twimg.com/amplify_video/2089896748969787392/vid/avc1/0/0/1440x1366/init.mp4", capturedAt: 20 },
    { url: "https://video.twimg.com/amplify_video/2089896748969787392/vid/avc1/1440x1366/full.mp4?tag=29", capturedAt: 10 }
  ];

  const result = utils.bestCapturedVariants(items);
  assert.deepEqual(result.map((item) => item.url), [items[2].url]);
  assert.equal(utils.bestCapturedVariants(items.slice(0, 2)).length, 0);
});

test("manifest is valid MV3 and references local extension files", () => {
  const root = path.resolve(__dirname, "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "塔克小工具 - 社群影片抓取插件");
  assert.ok(manifest.host_permissions.includes("https://*.pinterest.com/*"));
  assert.ok(manifest.host_permissions.includes("https://*.pinimg.com/*"));
  assert.ok(manifest.content_scripts.some((entry) => entry.matches.includes("https://*.pinterest.com/*") && entry.js.includes("content.js")));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel.default_path, "popup.html");
  assert.equal(manifest.action.default_popup, undefined);
  assert.ok(manifest.content_scripts.some((entry) => entry.matches.includes("https://www.threads.com/*")));
  assert.ok(manifest.content_scripts.some((entry) => entry.world === "MAIN" && entry.js.includes("page-hook.js")));
  assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(root, manifest.side_panel.default_path)));
  for (const script of manifest.content_scripts.flatMap((entry) => entry.js)) {
    assert.ok(fs.existsSync(path.join(root, script)));
  }
});

test("side panel starts idle and scans only after the user presses Scan", () => {
  const root = path.resolve(__dirname, "..");
  const source = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  const initializeBody = source.match(/async function initialize\(\) \{([\s\S]*?)\n\}/)?.[1] || "";

  assert.match(initializeBody, /renderIdle\(\)/);
  assert.doesNotMatch(initializeBody, /\bscan\(\)/);
  assert.match(source, /scanButton\.addEventListener\("click", scan\)/);
});

test("download cards attach a subtle pixel effect with reduced-motion fallback", () => {
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const script = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "popup.css"), "utf8");

  assert.match(html, /<script src="pixel-card\.js"><\/script>/);
  assert.match(script, /pixelEffects\.attachAll\(elements\.content\)/);
  assert.match(css, /\.video-card:hover/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.pixel-canvas \{ display: none; \}/);
});

test("media results default to All and expose GIF and MP4 filters", () => {
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const script = fs.readFileSync(path.join(root, "popup.js"), "utf8");

  assert.match(html, /data-media-filter="all"/);
  assert.match(html, /data-media-filter="gif"/);
  assert.match(html, /data-media-filter="mp4"/);
  assert.match(script, /mediaFilter: "all"/);
  assert.match(script, /filteredVideoEntries\(\)/);
});

test("X media records carry their post status ID and media ID helpers agree", () => {
  const records = utils.extractXMediaRecords({
    media_key: "7_222",
    expanded_url: "https://x.com/someone/status/9002/video/1",
    media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/222/pu/img/a.jpg",
    video_info: { variants: [{ content_type: "video/mp4", bitrate: 1, url: "https://video.twimg.com/ext_tw_video/222/pu/vid/avc1/720x1280/a.mp4" }] }
  });
  assert.equal(records[0].statusId, "9002");
  assert.equal(utils.xMediaId(records[0].poster), "222");
  assert.equal(utils.xMediaId(records[0].url), "222");
  assert.equal(utils.xMediaId("https://video.twimg.com/tweet_video/AbC_1.mp4"), "AbC_1");
});

test("extracts X media from server-rendered TanStack stream HTML", () => {
  const media = {
    __typename: "ApiMedia",
    ext_media_availability: { status: "Available" },
    expanded_url: "https://x.com/someone/status/9002/video/1",
    id_str: "222",
    media_url_https: "https://pbs.twimg.com/amplify_video_thumb/222/img/a.jpg",
    original_info: { height: 480, width: 854 },
    type: "video",
    video_info: {
      duration_millis: 12041,
      variants: [
        { content_type: "application/x-mpegURL", url: "https://video.twimg.com/amplify_video/222/pl/a.m3u8" },
        { content_type: "video/mp4", bitrate: 256000, url: "https://video.twimg.com/amplify_video/222/vid/avc1/480x270/low.mp4" },
        { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/amplify_video/222/vid/avc1/1280x720/high.mp4" }
      ]
    }
  };
  const payload = JSON.stringify({ tweet: { full_text: 'say "hi" {not json}', media_entities2: [media] } });
  const html = `<html><script data-tsr-stream-part="">self.$R["tsr"].push(JSON.parse(${JSON.stringify(payload)}))</script></html>`;
  const records = utils.extractXMediaRecordsFromHtml(html);
  assert.equal(records.length, 1);
  assert.equal(records[0].url, "https://video.twimg.com/amplify_video/222/vid/avc1/1280x720/high.mp4");
  assert.equal(records[0].statusId, "9002");
  assert.equal(utils.extractXMediaRecordsFromHtml("<html>no media</html>").length, 0);
});

test("recognises both legacy and api.x.com X API endpoints", () => {
  assert.ok(utils.isXApiUrl("https://x.com/i/api/graphql/abc/TweetDetail?x=1"));
  assert.ok(utils.isXApiUrl("https://api.x.com/graphql/j98hnwl/UserOriginalsTimeline"));
  assert.ok(utils.isXApiUrl("https://api.x.com/1.1/flow/timeline.json"));
  assert.equal(utils.isXApiUrl("https://pbs.twimg.com/media/a.jpg"), false);
});

function threadsPayload() {
  const media = (name, seconds) => ({
    code: `child-${name}`,
    video_versions: [{ type: 101, url: `https://instagram.example.fbcdn.net/o1/${name}.mp4?efg=1` }],
    video_dash_manifest: `<MPD mediaPresentationDuration="PT${seconds}S"></MPD>`,
    original_width: 1920,
    original_height: 1080
  });
  return {
    data: {
      items: [
        { post: { ...media("single", 59.4), code: "DhXsnlEDxv5", user: { username: "tack.lin" }, carousel_media: null } },
        {
          post: {
            code: "Carousel_1", user: { username: "someone" }, video_versions: null,
            carousel_media: [media("a", 10), { code: "photo", video_versions: null }, media("b", 20.5)]
          }
        }
      ]
    }
  };
}

test("extracts complete Threads MP4s keyed by the containing post", () => {
  const records = utils.extractThreadsMediaRecords(threadsPayload());
  assert.deepEqual(records.map((record) => [record.postCode, record.position, record.author, record.duration]), [
    ["DhXsnlEDxv5", 0, "tack.lin", 59.4],
    ["Carousel_1", 0, "someone", 10],
    ["Carousel_1", 2, "someone", 20.5]
  ]);
});

test("matches Threads videos by post and duration without guessing", () => {
  const records = utils.extractThreadsMediaRecords(threadsPayload());
  const match = (query) => utils.matchThreadsRecord(records, query)?.mediaKey;
  assert.equal(match({ postCode: "DhXsnlEDxv5" }), "DhXsnlEDxv5:0");
  assert.equal(match({ postCode: "Carousel_1", duration: 20.48, position: 0, videoCount: 1 }), "Carousel_1:2");
  assert.equal(match({ postCode: "Carousel_1", duration: NaN, position: 1, videoCount: 2 }), "Carousel_1:2");
  assert.equal(match({ postCode: "Carousel_1", duration: NaN, position: 0, videoCount: 1 }), undefined);
  assert.equal(match({ postCode: "other" }), undefined);
});

test("never substitutes a captured DASH fragment for an unmatched video", () => {
  const fragment = "https://instagram.example.fbcdn.net/o1/audio.mp4?efg=1&bytestart=0&byteend=1083";
  const track = "https://instagram.example.fbcdn.net/o1/audio.mp4?efg=1";
  const captured = [{ url: fragment, capturedAt: 2 }, { url: track, capturedAt: 1 }];
  assert.equal(utils.isDownloadableMediaUrl(fragment), false);
  assert.deepEqual(utils.mergeVideos([{ sources: [], poster: "", author: "x" }], captured), []);
  assert.equal(utils.mergeVideos([{ sources: [track], author: "x" }], captured)[0].url, track);
});

test("recognises Threads API endpoints", () => {
  assert.ok(utils.isThreadsApiUrl("/api/graphql"));
  assert.ok(utils.isThreadsApiUrl("https://www.threads.com/graphql/query"));
  assert.equal(utils.isThreadsApiUrl("https://example.com/api/graphql"), false);
});
