const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

for (const surface of ["popup", "options"]) {
  const elements = new Map();
  const timers = new Map();
  const writes = [];
  const errors = [];
  let transports = 0;
  let ready;
  let read;
  let timerId = 0;
  let failSave = false;
  let response;
  let poll;
  let pagehide;
  let granted = true;
  let failRegistration = false;
  const messages = [];
  const registered = [];
  const injected = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../manifest.json")));
  function element(id) {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        id,
        dataset: {},
        value: "",
        disabled: false,
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {} },
        addEventListener(name, listener) {
          listeners.set(name, listener);
        },
        fire(name) {
          listeners.get(name)();
        },
        setAttribute() {},
        appendChild() {},
        querySelector() {
          return null;
        },
        focus() {
          document.activeElement = this;
        },
      });
    }
    return elements.get(id);
  }
  const speedId = surface === "popup" ? "speedNumber" : "targetSpeed";
  const controls = [
    element(speedId),
    element("importButton"),
    element("resetDefaultsButton"),
  ];
  const document = {
    body: { dataset: {} },
    activeElement: null,
    addEventListener(name, listener) {
      if (name === "DOMContentLoaded") ready = listener;
    },
    getElementById: element,
    querySelectorAll(selector) {
      return selector.startsWith("input:not") ? controls : [];
    },
    createElement(tag) { return element(`created-${elements.size}-${tag}`); },
    createDocumentFragment() {
      return { appendChild() {} };
    },
  };
  const chrome = {
    runtime: { lastError: null, getManifest: () => manifest },
    storage: {
      local: {
        get(keys, callback) {
          callback({ watchDashTelemetryEnabled: true });
        },
      },
      sync: {
        get(keys, callback) {
          read = callback;
        },
        set(value, callback) {
          writes.push(value);
          chrome.runtime.lastError = failSave
            ? { message: "private synthetic message" }
            : null;
          callback();
          chrome.runtime.lastError = null;
        },
      },
    },
    scripting: {
      unregisterContentScripts(query, callback) { callback(); },
      registerContentScripts(scripts, callback) {
        registered.push(...scripts);
        chrome.runtime.lastError = failRegistration ? { message: "registration failed" } : null;
        callback();
        chrome.runtime.lastError = null;
      },
      executeScript(query, callback) { injected.push(query); callback(); },
    },
    permissions: {
      request(query, callback) {
        assert.deepStrictEqual(Array.from(query.origins), ["https://media.example/*"]);
        callback(granted);
      },
      contains(query, callback) {
        callback(true);
      },
    },
    tabs: {
      query(query, callback) {
        callback([{ id: 1, url: "https://media.example/watch" }]);
      },
      sendMessage(id, message, callback) {
        messages.push(message);
        callback(response);
      },
    },
  };
  const context = vm.createContext({
    document,
    chrome,
    console,
    URL,
    AbortController,
    navigator: {
      get doNotTrack() {
        throw new Error("private privacy failure");
      },
    },
    WatchDashTelemetryConfig: {
      enabled: true,
      endpoint: "https://collector.example/v1/events",
    },
    fetch() {
      transports += 1;
      return Promise.resolve({ status: 204 });
    },
    setInterval(callback) { poll = callback; },
    addEventListener(name, callback) { if (name === "pagehide") pagehide = callback; },
    setTimeout(callback) {
      timers.set(++timerId, callback);
      return timerId;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  });
  for (const file of [
    "src/shared/defaults.js",
    "src/shared/settings.js",
    "src/shared/telemetry.js",
    `src/${surface}/${surface}.js`,
  ]) {
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
      context,
      { filename: file },
    );
  }
  const telemetry = context.WatchDashTelemetry;
  context.WatchDashTelemetry = {
    ...telemetry,
    error(category, route) {
      errors.push({ category, route });
      telemetry.error(category, route);
    },
  };
  ready();
  assert(
    controls.every((control) => control.disabled),
    `${surface}: initial controls must wait for storage`,
  );
  element(speedId).value = "1.55";
  element(speedId).fire("change");
  assert.strictEqual(writes.length, 0, `${surface}: no writes before read`);
  chrome.runtime.lastError = { message: "private synthetic load failure" };
  read({});
  chrome.runtime.lastError = null;
  assert(element("settingsStatus").textContent.includes("Could not load"));
  assert.strictEqual(element("retrySettings").hidden, false);
  assert(controls.every((control) => control.disabled));
  assert.deepStrictEqual(errors, [
    {
      category: "storage_failed",
      route: surface === "popup" ? "popup" : "settings",
    },
  ]);

  element("retrySettings").focus();
  element("retrySettings").fire("click");
  assert.strictEqual(
    document.activeElement,
    element("settingsStatus"),
    `${surface}: focus remains visible after hiding Retry`,
  );
  read({
    watchDashSettings: context.WatchDashSettings.toStorageValue({
      targetSpeed: 1.75,
      maxSpeed: 3,
    }),
  });
  assert(controls.every((control) => !control.disabled));
  assert.strictEqual(Number(element(speedId).value), 1.75);
  assert.strictEqual(writes.length, 0);

  failSave = true;
  element(speedId).value = "1.55";
  element(speedId).fire("change");
  assert.strictEqual(writes.length, 1);
  assert.strictEqual(
    timers.size,
    0,
    `${surface}: immediate flush clears debounce timer`,
  );
  for (const callback of timers.values()) callback();
  assert.strictEqual(
    writes.length,
    1,
    `${surface}: failed save waits for manual Retry`,
  );
  assert(element("settingsStatus").textContent.includes("not saved"));
  assert.strictEqual(Number(element(speedId).value), 1.55);
  failSave = false;
  element("retrySettings").focus();
  element("retrySettings").fire("click");
  assert.strictEqual(writes.length, 2);
  assert.strictEqual(document.activeElement, element("settingsStatus"));
  assert.strictEqual(
    element("settingsStatus").textContent,
    "Preferences saved.",
  );
  if (surface === "popup") {
    response = { ok: true, status: { platform: "generic", platformLabel: "HTML5 video", activeSpeed: 1.55 } };
    poll();
    assert.strictEqual(document.body.dataset.connected, "true");
    assert(element("platform").textContent.includes("HTML5 video"));
    element("speed").value = "1.6";
    element("speed").fire("input");
    element("speed").value = "1.8";
    element("speed").fire("input");
    assert.strictEqual(writes.length, 2, "slider writes are debounced");
    assert.strictEqual(messages.at(-1).type, "watch-dash:set-settings");
    assert.strictEqual(messages.at(-1).settings.targetSpeed, 1.8);
    for (const [id, callback] of timers) { timers.delete(id); callback(); }
    assert.strictEqual(writes.length, 3);
    assert.strictEqual(writes.at(-1).watchDashSettings.settings.targetSpeed, 1.8);
    element("speed").value = "2";
    element("speed").fire("input");
    pagehide();
    assert.strictEqual(writes.length, 4, "pagehide flushes the latest change");
    response = undefined;
    poll();
    assert.strictEqual(
      document.body.dataset.connected,
      "stale",
      "one missed poll keeps the last reading",
    );
    poll();
    poll();
    assert.strictEqual(document.body.dataset.connected, "false");
    assert.strictEqual(element("enableSite").hidden, false);
    granted = false;
    element("enableSite").fire("click");
    assert.strictEqual(registered.length, 0);
    assert(element("siteStatus").textContent.includes("not granted"));
    granted = true;
    failRegistration = true;
    element("enableSite").fire("click");
    assert.strictEqual(injected.length, 0);
    failRegistration = false;
    element("enableSite").fire("click");
    assert.strictEqual(injected.length, 1);
    assert.deepStrictEqual(Array.from(injected[0].files), manifest.content_scripts[0].js);
    assert.deepStrictEqual(Array.from(registered.at(-1).matches), ["https://media.example/*"]);
    assert.strictEqual(registered.at(-1).persistAcrossSessions, true);
  }

  assert.strictEqual(
    transports,
    0,
    `${surface}: unavailable privacy signals leave UI recovery intact without transport`,
  );
}

console.log("UI storage recovery OK");

// The ad-speed case sits here because scripts/test-unit.js is already at its size ceiling.
function loadContentScripts(files, extras) {
  const context = Object.assign({ console, URL, setTimeout, clearTimeout }, extras || {});
  context.globalThis = context;
  context.window = context.window || context;
  vm.createContext(context);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  return context;
}

function testAdPlaybackLeavesBoostOnSiteOff() {
  const mode = loadContentScripts(["src/content/playback-mode.js"]).WatchDashPlaybackMode;
  assert.throws(
    () => mode.transition("ad", "site-off", "ad"),
    /illegal playback transition: ad \+ site-off -> ad/,
  );
  assert.throws(
    () => mode.transition("ad", "extension-off", "ad"),
    /illegal playback transition: ad \+ extension-off -> ad/,
  );
  const restored = mode.transition("ad", "site-off");
  assert.strictEqual(restored.state, "content");
  assert.strictEqual(restored.effect, "restore");
  assert.strictEqual(restored.enforceSpeed, false);
  assert.strictEqual(
    mode.eventFor({
      storageReady: true,
      siteDisabled: true,
      enabled: true,
      hasPlatform: true,
      adShowing: true,
      wasAd: true,
    }),
    "site-off",
  );

  let onChanged;
  const video = {
    playbackRate: 1,
    defaultPlaybackRate: 1,
    paused: false,
    duration: 30,
    currentTime: 2,
  };
  function element() {
    return {
      dataset: {},
      classList: { add() {}, remove() {} },
      setAttribute() {},
      append() {},
      querySelector() { return { textContent: "" }; },
    };
  }
  loadContentScripts(
    [
      "src/shared/defaults.js",
      "src/shared/settings.js",
      "src/content/playback-mode.js",
      "src/content/speed-toast.js",
      "src/content/watch-dash.js",
    ],
    {
      location: {
        hostname: "www.youtube.com",
        origin: "https://www.youtube.com",
        pathname: "/watch",
        href: "https://www.youtube.com/watch?v=ad",
      },
      chrome: {
        runtime: { lastError: null, onMessage: { addListener() {} } },
        storage: {
          sync: {
            get(keys, callback) { callback({ watchDashSettings: { settings: {} } }); },
            set() {},
          },
          onChanged: { addListener(listener) { onChanged = listener; } },
        },
      },
      document: {
        addEventListener() {},
        getElementById() { return null; },
        createElement: element,
        documentElement: { appendChild() {} },
        visibilityState: "visible",
      },
      window: {
        addEventListener() {},
        setTimeout() { return 1; },
        clearTimeout() {},
        setInterval() {},
      },
      MutationObserver: class { observe() {} disconnect() {} },
      WatchDashMedia: {
        findActiveVideo() { return video; },
        listVideos() { return [video]; },
      },
      WatchDashAutomation: {},
      WatchDashPlatforms: [{ id: "youtube", label: "YouTube", hostPatterns: ["youtube.com"] }],
      WatchDashYouTubeController: {
        isAdShowing() { return true; },
        applyQualityTarget() {},
      },
    },
  );

  assert.strictEqual(video.playbackRate, 16);
  function store(settings) {
    onChanged({ watchDashSettings: { newValue: { settings } } }, "sync");
  }
  store({ disabledOrigins: ["https://www.youtube.com"] });
  assert.strictEqual(video.playbackRate, 1);
  store({});
  assert.strictEqual(video.playbackRate, 16);
  store({ enabled: false });
  assert.strictEqual(video.playbackRate, 1);
}

testAdPlaybackLeavesBoostOnSiteOff();
