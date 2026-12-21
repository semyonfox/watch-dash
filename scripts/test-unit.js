const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const settingsTools = require("../src/shared/settings.js");
const sponsorBlock = require("../src/background/sponsorblock.js");

const scripts = Object.fromEntries(
  ["src/shared/settings.js", "src/content/core.js", "src/content/youtube.js", "src/content/skips.js"].map((file) => [
    file,
    new vm.Script(fs.readFileSync(path.join(root, file), "utf8"), { filename: file }),
  ]),
);

// a fake page that dispatches media events the way the browser does: after the
// property write, as a separate task that reads the element's current state
function createPage({
  host = "www.youtube.com",
  url,
  stored = {},
  siteSpeeds = {},
  youtube = false,
  skips = false,
  segments = [],
  markup = {},
} = {}) {
  const listeners = {};
  const keyListeners = [];
  const queue = [];
  const observers = [];
  const messageListeners = [];
  const storageListeners = [];
  const toasts = [];
  const local = { [settingsTools.siteSpeedsKey]: siteSpeeds };
  const classes = new Set();
  const videos = [];
  let adSkipButton = null;
  const elements = { ...markup };
  const timers = [];

  const player = {
    classList: { contains: (name) => classes.has(name) },
    querySelectorAll: () => videos.filter((video) => video.inPlayer),
    querySelector: () => adSkipButton,
    contains: (video) => video.inPlayer,
  };

  function fire(target, type) {
    for (const listener of listeners[type] || []) {
      listener({ type, target });
    }
  }

  class FakeVideo {
    constructor({ rate = 1, inPlayer = true } = {}) {
      this.localName = "video";
      this.rate = rate;
      this.muted = false;
      this.paused = false;
      this.currentTime = 0;
      this.inPlayer = inPlayer;
    }

    get playbackRate() {
      return this.rate;
    }

    set playbackRate(value) {
      this.rate = value;
      queue.push(() => fire(this, "ratechange"));
    }

    closest(selector) {
      return selector === "#movie_player" && this.inPlayer ? player : null;
    }

    getBoundingClientRect() {
      return { width: 640, height: 360 };
    }
  }

  const toastDiv = {
    classList: { add() {}, remove() {} },
    set textContent(text) {
      toasts.push(text);
    },
  };

  const context = vm.createContext({
    console,
    URL,
    location: { hostname: host, href: url || `https://${host}/watch?v=dQw4w9WgXcQ` },
    navigator: { userActivation: { isActive: false } },
    setTimeout: (callback) => timers.push(callback),
    clearTimeout: () => {},
    setInterval: () => 0,
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe() {}
      disconnect() {}
    },
    document: {
      fullscreenElement: null,
      documentElement: { dataset: {}, append(element) { element.parentNode = this; } },
      addEventListener(type, listener) {
        (listeners[type] ||= []).push(listener);
      },
      body: {},
      visibilityState: "visible",
      querySelectorAll: (selector) => (selector === "video" ? videos : elements[selector] || []),
      querySelector: (selector) => (elements[selector] || [])[0] || null,
      getElementById: (id) => (id === "movie_player" && youtube ? player : null),
      createElement: () => ({
        attachShadow: () => ({ innerHTML: "", querySelector: () => toastDiv }),
      }),
    },
    window: {
      get top() {
        return this;
      },
      addEventListener(type, listener) {
        if (type === "keydown") {
          keyListeners.push(listener);
        }
      },
    },
    chrome: {
      runtime: {
        id: "watch-dash",
        onMessage: { addListener: (listener) => messageListeners.push(listener) },
        sendMessage: async () => ({ segments }),
      },
      storage: {
        sync: {
          get: async () => ({ [settingsTools.storageKey]: stored }),
          set: async () => {},
        },
        local: {
          get: async (key) => ({ [key]: local[key] }),
          set: async (values) => Object.assign(local, values),
        },
        onChanged: { addListener: (listener) => storageListeners.push(listener) },
      },
    },
  });

  scripts["src/shared/settings.js"].runInContext(context);
  scripts["src/content/core.js"].runInContext(context);
  if (youtube) {
    scripts["src/content/youtube.js"].runInContext(context);
  }
  if (skips) {
    scripts["src/content/skips.js"].runInContext(context);
  }

  return {
    context,
    local,
    toasts,
    // a stand-in for a player button or ad marker that the skips module looks up
    addElement(selector, { text = "", label = null, shadowRoot = null } = {}) {
      const element = {
        clicks: 0,
        shown: true,
        textContent: text,
        shadowRoot,
        click() {
          this.clicks += 1;
        },
        checkVisibility() {
          return this.shown;
        },
        closest: () => null,
        getAttribute: (name) => (name === "aria-label" ? label : null),
      };
      (elements[selector] ||= []).push(element);
      return element;
    },
    showAdSkipButton() {
      adSkipButton = {
        clicks: 0,
        click() {
          this.clicks += 1;
        },
        checkVisibility: () => true,
      };
      return adSkipButton;
    },
    removeElements(selector) {
      delete elements[selector];
    },
    runTimers() {
      while (timers.length) {
        timers.shift()();
      }
    },
    // the skips module coalesces work into timers, so tests flush them explicitly
    async check() {
      await this.settle();
      for (const video of videos) {
        fire(video, "timeupdate");
      }
      while (timers.length) {
        timers.shift()();
      }
      await this.settle();
    },
    addVideo(options) {
      const video = new FakeVideo(options);
      videos.push(video);
      return video;
    },
    fire,
    // run queued media events until the page is quiet, including ones they cause
    async settle() {
      await new Promise(setImmediate);
      while (queue.length) {
        queue.shift()();
        await new Promise(setImmediate);
      }
    },
    playerReset(video, rate) {
      video.rate = rate;
      queue.push(() => fire(video, "ratechange"));
    },
    setAd(showing) {
      if (showing) {
        classes.add("ad-showing");
      } else {
        classes.delete("ad-showing");
      }
      for (const observer of observers) {
        observer.callback();
      }
    },
    changeSettings(next) {
      const newValue = settingsTools.normalize({ ...stored, ...next });
      stored = newValue;
      for (const listener of storageListeners) {
        listener({ [settingsTools.storageKey]: { newValue } }, "sync");
      }
    },
    message(message) {
      let response = null;
      for (const listener of messageListeners) {
        listener(message, { id: "watch-dash" }, (value) => {
          response = value;
        });
      }
      return response;
    },
    key(key, target = { closest: () => null, isContentEditable: false }, modifiers = {}) {
      const event = {
        key,
        code: "",
        defaultPrevented: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        ...modifiers,
        composedPath: () => [target],
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      };
      for (const listener of keyListeners) {
        listener(event);
      }
      return event;
    },
  };
}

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

  page.changeSettings({ disabledSites: [] });
  await page.settle();
  assert.equal(video.playbackRate, 2);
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

  page.setAd(false);
  await page.settle();
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, false);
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
