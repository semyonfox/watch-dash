const test = require("node:test");
const assert = require("node:assert/strict");
const settingsTools = require("../src/shared/settings.js");
const sponsorBlock = require("../src/background/sponsorblock.js");
const { createPage } = require("./fake-page.js");

test("normalize rejects coerced values and unknown categories", () => {
  const settings = settingsTools.normalize({
    enabled: "false",
    defaultSpeed: 40,
    speedStep: "0.5",
    sponsorBlockCategories: ["intro", "malware", "sponsor"],
  });

  assert.equal(settings.enabled, true);
  assert.equal(settings.defaultSpeed, 16);
  assert.equal(settings.speedStep, settingsTools.defaults.speedStep);
  assert.deepEqual(settings.sponsorBlockCategories, ["sponsor", "intro"]);
  assert.deepEqual(settingsTools.normalize(null), settingsTools.normalize({}));
});

test("v1 settings carry over under their old names", () => {
  const settings = settingsTools.normalize({
    targetSpeed: 1.5,
    youtubeAdSpeedup: false,
    skipIntros: false,
    continuePlaying: false,
    increaseHotkey: "Alt+code:BracketRight",
    disabledOrigins: ["https://www.netflix.com", "not an origin"],
    youtubeQualityControls: true,
    qualityTargetHeight: 1080,
  });

  assert.equal(settings.defaultSpeed, 1.5);
  assert.equal(settings.adSpeedup, false);
  assert.equal(settings.skipIntro, false);
  assert.equal(settings.skipStillHere, false);
  assert.equal(settings.increaseKey, "Alt+code:BracketRight");
  assert.deepEqual(settings.disabledSites, ["netflix.com"]);
  assert.equal(settings.youtubeQuality, "1080");
  assert.equal(settingsTools.normalize({ skipIntro: true, skipIntros: false }).skipIntro, true, "v2 names win");
});

test("a site switched off is left alone while others keep working", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 }, stored: { disabledSites: ["youtube.com"] } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  assert.equal(video.playbackRate, 1);
  assert.equal(page.key("+").defaultPrevented, false);
  const status = page.message({ type: "watch-dash:status" });
  assert.equal(status.siteDisabled, true);
  assert.equal(status.enabled, false);
  page.message({ type: "watch-dash:command", command: "increase-speed" });
  await page.settle();
  assert.deepEqual({ ...page.local[settingsTools.siteSpeedsKey] }, { "youtube.com": 2 });
  assert.deepEqual(page.toasts, []);

  page.changeSettings({ disabledSites: [] });
  await page.settle();
  assert.equal(video.playbackRate, 2);

  // crunchyroll's player iframe has its own host, but the popup offers the tab's
  const frame = createPage({ host: "static.crunchyroll.com", stored: { disabledSites: ["crunchyroll.com"] } });
  frame.addVideo();
  await frame.settle();
  assert.equal(frame.message({ type: "watch-dash:status" }).siteDisabled, true);
  assert.equal(createPage({ host: "notcrunchyroll.com", stored: { disabledSites: ["crunchyroll.com"] } }).message({ type: "watch-dash:status" }).siteDisabled, false);
});

test("remembered site speed applies when a video starts", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 1.75 } });
  const video = page.addVideo();
  await page.settle();

  page.fire(video, "play");
  await page.settle();

  assert.equal(video.playbackRate, 1.75);
});

test("player resets are re-applied but the player wins after four rounds", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  for (let round = 1; round <= 4; round += 1) {
    page.playerReset(video, 1);
    await page.settle();
    assert.equal(video.playbackRate, 2, `round ${round} should be fought`);
  }

  page.playerReset(video, 1);
  await page.settle();
  assert.equal(video.playbackRate, 1);
});

test("a speed picked in the site's own menu is followed but not saved", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.context.navigator.userActivation.isActive = true;
  page.playerReset(video, 1.25);
  await page.settle();

  assert.equal(video.playbackRate, 1.25);
  assert.equal(page.message({ type: "watch-dash:status" }).rate, 1.25);
  assert.equal(page.local[settingsTools.siteSpeedsKey]["youtube.com"], 2);
});

test("a reset right after a new source loads is fought even after a click", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.context.navigator.userActivation.isActive = true;
  page.fire(video, "loadstart");
  page.playerReset(video, 1);
  await page.settle();

  assert.equal(video.playbackRate, 2);
});

test("a reset after a seek is fought even right after a key press", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  // the arrow key that caused the seek leaves the page with user activation
  page.context.navigator.userActivation.isActive = true;
  page.fire(video, "seeking");
  page.fire(video, "seeked");
  page.playerReset(video, 1);
  await page.settle();

  assert.equal(video.playbackRate, 2);
  assert.equal(page.message({ type: "watch-dash:status" }).rate, 2);
});

test("hotkeys step the speed and save it for the site", async () => {
  const page = createPage();
  const video = page.addVideo();
  await page.settle();

  const event = page.key("+");
  await page.settle();

  assert.equal(event.defaultPrevented, true);
  assert.equal(video.playbackRate, 1.1);
  assert.equal(page.local[settingsTools.siteSpeedsKey]["youtube.com"], 1.1);

  // ctrl and cmd with "=" are the browser's zoom in
  for (const modifier of ["ctrlKey", "metaKey"]) {
    assert.equal(page.key("=", undefined, { [modifier]: true }).defaultPrevented, false, modifier);
  }
  await page.settle();
  assert.equal(video.playbackRate, 1.1);
});

test("hotkeys follow custom bindings", async () => {
  const page = createPage({ stored: { increaseKey: "Alt+code:BracketRight", resetKey: "" } });
  const video = page.addVideo();
  await page.settle();

  assert.equal(page.key("+").defaultPrevented, false, "the old default is unbound");
  assert.equal(page.key("=").defaultPrevented, false, "and so is its alias");
  page.key("]", undefined, { altKey: true, code: "BracketRight" });
  await page.settle();
  assert.equal(video.playbackRate, 1.1);

  assert.equal(page.key("\\").defaultPrevented, false, "a cleared binding is off");
});

test("hotkeys are ignored while typing", async () => {
  const page = createPage();
  const video = page.addVideo();
  await page.settle();

  const event = page.key("+", { closest: () => ({}), isContentEditable: false });
  await page.settle();

  assert.equal(event.defaultPrevented, false);
  assert.equal(video.playbackRate, 1);
});

test("turning WatchDash off only undoes the speed it set", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const ours = page.addVideo();
  await page.settle();
  page.fire(ours, "play");
  await page.settle();

  // an element the site set up on its own was never written by WatchDash
  const theirs = page.addVideo({ rate: 1.5 });

  page.changeSettings({ enabled: false });
  await page.settle();

  assert.equal(ours.playbackRate, 1);
  assert.equal(theirs.playbackRate, 1.5);
});

test("youtube ads run at ad speed muted, then restore speed and sound", async () => {
  const page = createPage({ youtube: true, siteSpeeds: { "youtube.com": 1.5 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.setAd(true);
  await page.settle();
  assert.equal(video.playbackRate, 16);
  assert.equal(video.muted, true);
  assert.equal(page.message({ type: "watch-dash:status" }).adActive, true);

  // the ad's own load resets the element, which must not end the fast-forward
  page.fire(video, "loadstart");
  page.playerReset(video, 1);
  page.fire(video, "loadedmetadata");
  await page.settle();
  assert.equal(video.playbackRate, 16);

  // rounds spent fighting resets during the ad must not leave the content none
  for (let round = 0; round < 4; round += 1) {
    page.playerReset(video, 1);
    await page.settle();
  }

  page.setAd(false);
  await page.settle();
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, false);
  page.playerReset(video, 1);
  await page.settle();
  assert.equal(video.playbackRate, 1.5);
});

test("a video muted before the ad stays muted after it", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  video.muted = true;
  await page.settle();

  page.setAd(true);
  page.setAd(false);
  await page.settle();

  assert.equal(video.muted, true);
});

test("switching WatchDash off mid-ad restores normal speed", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  await page.settle();

  page.setAd(true);
  await page.settle();
  assert.equal(video.playbackRate, 16);

  page.changeSettings({ enabled: false });
  await page.settle();

  assert.equal(video.playbackRate, 1);
  assert.equal(video.muted, false);

  // an ad already showing while stored settings load is left alone too
  const early = createPage({ youtube: true, stored: { enabled: false } });
  const ad = early.addVideo();
  early.setAd(true);
  assert.equal(ad.playbackRate, 1);
  assert.equal(ad.muted, false);
});

test("sponsorblock segments are skipped once while playing", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    segments: [{ start: 10, end: 40, category: "sponsor", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  video.paused = true;
  video.currentTime = 12;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 12, "paused playback is never moved");

  video.paused = false;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 40);
  assert.deepEqual(page.toasts.slice(-1), ["Skipped sponsor"]);

  // seeking back into the segment means the viewer wants to watch it
  video.currentTime = 20;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 20);
});

test("sponsorblock skips on time at high speed instead of on the next timeupdate", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    siteSpeeds: { "youtube.com": 16 },
    segments: [{ start: 10, end: 13, category: "interaction", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  // at 16x the next timeupdate would land 4 seconds later, past this segment
  video.currentTime = 8;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 8);

  // the timer set on that timeupdate fires once playback reaches the segment
  video.currentTime = 10.05;
  page.runTimers();
  assert.equal(video.currentTime, 13);
});

test("sponsorblock never seeks during an ad", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    segments: [{ start: 0, end: 30, category: "intro", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  page.setAd(true);
  video.currentTime = 2;
  page.fire(video, "timeupdate");

  assert.equal(video.currentTime, 2);
});

test("sponsorblock lookups send only a hash prefix and keep valid skip segments", async () => {
  const videoId = "dQw4w9WgXcQ";
  const requested = [];
  const fakeFetch = async (url) => {
    requested.push(url);
    return {
      status: 200,
      ok: true,
      json: async () => [
        { videoID: "otherVideo1", segments: [{ segment: [0, 5], category: "sponsor", UUID: "x", actionType: "skip" }] },
        {
          videoID: videoId,
          segments: [
            { segment: [5, 20], category: "sponsor", UUID: "keep", actionType: "skip" },
            { segment: [30, 25], category: "intro", UUID: "backwards", actionType: "skip" },
            { segment: [40, 50], category: "sponsor", UUID: "mute", actionType: "mute" },
          ],
        },
      ],
    };
  };

  const segments = await sponsorBlock.fetchSegments(videoId, ["sponsor", "intro"], fakeFetch);

  assert.deepEqual(segments, [{ start: 5, end: 20, category: "sponsor", uuid: "keep" }]);
  assert.match(requested[0], /\/skipSegments\/[0-9a-f]{4}\?/);
  assert.ok(!requested[0].includes(videoId));
});

test("sites the user enabled are registered again after an update clears them", async () => {
  const listeners = {};
  const on = (name) => ({ addListener: (listener) => (listeners[name] = listener) });
  let registered = [{ id: "watchdash_old", matches: ["https://gone.example/*"] }];
  const chrome = {
    runtime: { id: "w", getManifest: () => ({ host_permissions: ["*://*.youtube.com/*"] }), onInstalled: on("installed"), onMessage: on("message") },
    permissions: { getAll: async () => ({ origins: ["*://*.youtube.com/*", "https://jellyfin.lan/*"] }), onAdded: on("added"), onRemoved: on("removed") },
    scripting: {
      getRegisteredContentScripts: async () => registered,
      unregisterContentScripts: async ({ ids }) => (registered = registered.filter((script) => !ids.includes(script.id))),
      registerContentScripts: async (scripts) => registered.push(...scripts),
    },
    storage: { sync: { get: async () => ({}) } },
    commands: { onCommand: on("command") },
  };
  const source = require("node:fs").readFileSync(require.resolve("../src/background/service-worker.js"), "utf8");
  require("node:vm").runInNewContext(source, { chrome, console, WatchDashSettings: settingsTools, WatchDashSponsorBlock: sponsorBlock });

  // overlapping requests must not register the same id twice
  listeners.installed();
  listeners.added();
  await new Promise((resolve) => listeners.message({ type: "watch-dash:sync-sites" }, { id: "w" }, resolve));
  assert.deepEqual(registered.map((script) => script.id), ["site:https://jellyfin.lan/*"]);
  assert.deepEqual([...registered[0].js], [...settingsTools.siteScriptFiles]);
});

test("sponsorblock treats 404 as no segments", async () => {
  const segments = await sponsorBlock.fetchSegments("aaaaaaaaaaa", ["sponsor"], async () => ({
    status: 404,
    ok: false,
  }));

  assert.deepEqual(segments, []);
});

test("netflix skip buttons are clicked once and only when their setting is on", async () => {
  const page = createPage({ host: "www.netflix.com", skips: true, stored: { skipRecap: false } });
  page.addVideo();
  const intro = page.addElement("[data-uia='player-skip-intro']");
  const recap = page.addElement("[data-uia='player-skip-recap'], [data-uia='player-skip-preplay']");

  await page.check();
  await page.check();

  assert.equal(intro.clicks, 1, "the cooldown stops a second click on the same button");
  assert.equal(recap.clicks, 0);
  assert.ok(page.toasts.includes("Skipped intro"));
  assert.equal(page.message({ type: "watch-dash:status" }).platform, "Netflix");
});

test("amazon counts as Prime Video only on its video pages", async () => {
  for (const [url, clicks] of [
    ["https://www.amazon.co.uk/gp/video/detail/B1", 1],
    ["https://www.amazon.de/-/en/gp/video/detail/B1", 1],
    ["https://www.amazon.com/dp/B1", 0],
    ["https://www.amazon.com.evil.test/gp/video/detail/B1", 0],
  ]) {
    const page = createPage({ host: new URL(url).hostname, url, skips: true });
    const skip = page.addElement(".atvwebplayersdk-skipelement-button");
    await page.check();
    assert.equal(skip.clicks, clicks, url);
  }
});

test("a shared skip button is matched by its text", async () => {
  const page = createPage({ host: "play.max.com", skips: true, stored: { skipRecap: false } });
  page.addVideo();
  const button = page.addElement("[data-testid='player-ux-skip-button']", { text: "Skip Recap" });

  await page.check();
  assert.equal(button.clicks, 0, "recap skipping is off, and this is not an intro");

  button.textContent = "Skip Intro";
  await page.check();
  assert.equal(button.clicks, 1);
});

test("shadow root selectors reach buttons inside web components", async () => {
  const page = createPage({ host: "www.disneyplus.com", skips: true });
  page.addVideo();
  const inner = { clicks: 0, click() { this.clicks += 1; }, checkVisibility: () => true, closest: () => null, getAttribute: () => null, textContent: "" };
  const skipButton = { shadowRoot: { querySelectorAll: (selector) => (selector === "button" ? [inner] : []) } };
  page.addElement("skip-overlay", {
    shadowRoot: { querySelectorAll: (selector) => (selector === "skip-button" ? [skipButton] : []) },
  });

  await page.check();

  assert.equal(inner.clicks, 1);
});

test("streaming ads run at the site's capped speed, muted, then restore", async () => {
  const page = createPage({ host: "www.hulu.com", skips: true, siteSpeeds: { "hulu.com": 1.5 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();
  assert.equal(video.playbackRate, 1.5);

  page.addElement(".AdUnitView__adBar");
  await page.check();
  assert.equal(video.playbackRate, 8, "hulu is capped below the 16x default");
  assert.equal(video.muted, true);

  // an ad player that starts its own element mid-ad gets the same treatment
  const adVideo = page.addVideo();
  page.fire(adVideo, "play");
  await page.settle();
  assert.equal(adVideo.playbackRate, 8);
  assert.equal(adVideo.muted, true);

  page.removeElements(".AdUnitView__adBar");
  await page.check();
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, false);
  assert.equal(adVideo.muted, false);
});

test("jellyfin is found by its own markup on any address", async () => {
  const meta = "meta[name='application-name'][content*='Jellyfin' i]";
  const page = createPage({ host: "localhost", skips: true, markup: { [meta]: [{}] } });
  page.addVideo();
  const intro = page.addElement(".btnSkipIntro, button[title*='Skip Intro' i]");

  await page.check();

  assert.equal(intro.clicks, 1);
  assert.equal(page.message({ type: "watch-dash:status" }).platform, "Jellyfin");
  assert.equal(createPage({ host: "localhost", skips: true }).message({ type: "watch-dash:status" }).platform, "HTML5 video");
});

test("hidden ad markers are ignored", async () => {
  const page = createPage({ host: "www.hulu.com", skips: true });
  const video = page.addVideo();
  page.addElement(".AdUnitView__adBar").shown = false;

  await page.check();

  assert.equal(video.playbackRate, 1);
  assert.equal(page.message({ type: "watch-dash:status" }).adActive, false);
});

test("youtube's ad is skipped once the skip button shows", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  video.duration = 30;
  await page.settle();

  const early = page.showAdSkipButton();
  page.fire(video, "timeupdate");
  assert.equal(early.clicks, 0, "no ad, so nothing to skip");

  page.setAd(true);
  await page.settle();
  page.fire(video, "timeupdate");
  page.fire(video, "timeupdate");

  // youtube reports untrusted clicks on its skip button to ad block detection
  assert.equal(early.clicks, 0, "the button is never clicked");
  assert.equal(video.currentTime, 30, "the ad is ended by seeking instead");
  assert.ok(page.toasts.includes("Skipped ad"));
});
