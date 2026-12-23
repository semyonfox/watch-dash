const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const settingsTools = require("../src/shared/settings.js");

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
  const href = url || `https://${host}/watch?v=dQw4w9WgXcQ`;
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
    location: { hostname: host, href, pathname: new URL(href).pathname },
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

// like chrome, unregistering an id that isn't there is an error
function createWorker({ registered = [], failRegister = false } = {}) {
  const listeners = {};
  const on = (name) => ({ addListener: (listener) => (listeners[name] = listener) });
  let current = registered.map((id) => ({ id }));
  const has = (id) => current.some((script) => script.id === id);
  const chrome = {
    runtime: {
      id: "w",
      getManifest: () => ({ host_permissions: ["*://*.youtube.com/*"] }),
      onInstalled: on("installed"),
      onMessage: on("message"),
    },
    permissions: {
      getAll: async () => ({ origins: ["*://*.youtube.com/*", "https://jellyfin.lan/*"] }),
      onAdded: on("added"),
      onRemoved: on("removed"),
    },
    scripting: {
      getRegisteredContentScripts: async () => current,
      unregisterContentScripts: async (filter) => {
        if (!filter.ids.every(has)) {
          throw new Error("Nonexistent script ID");
        }
        current = current.filter((script) => !filter.ids.includes(script.id));
      },
      registerContentScripts: async (added) => {
        if (failRegister || added.some((script) => has(script.id))) {
          throw new Error("could not register");
        }
        current.push(...added);
      },
    },
    storage: { sync: { get: async () => ({}) } },
    commands: { onCommand: on("command") },
  };
  const source = fs.readFileSync(path.join(root, "src/background/service-worker.js"), "utf8");
  vm.runInNewContext(source, { chrome, console: { warn() {} }, WatchDashSettings: settingsTools, WatchDashSponsorBlock: {} });

  return {
    listeners,
    registered: () => current,
    syncSites: () =>
      new Promise((resolve) => {
        listeners.message({ type: "watch-dash:sync-sites" }, { id: "w" }, (reply) => resolve(reply.ok));
      }),
  };
}

module.exports = { createPage, createWorker };
