(function watchDashCore(root) {
  const settingsTools = root.WatchDashSettings;

  // executeScript can re-run the bundle in a tab that already has it
  if (!settingsTools || root.WatchDash) {
    return;
  }

  const rateEpsilon = 0.001;
  const loadGraceMs = 4000;
  const playbackGraceMs = 1500;
  const conflictLimit = 4;
  const conflictForgiveMs = 10000;
  const toastMs = 1200;
  const commands = ["increase-speed", "decrease-speed", "reset-speed", "toggle-enabled"];
  const hotkeyCommands = [
    ["increaseKey", "increase-speed"],
    ["decreaseKey", "decrease-speed"],
    ["resetKey", "reset-speed"],
  ];

  const host = settingsTools.siteKey(location.hostname);
  const videoStates = new WeakMap();
  const settingsListeners = [];
  const mutedByUs = new Set();

  // settings is storedSettings switched off wherever it shouldn't apply, meaning
  // disabled sites, pages without a player like amazon's shop, and any page until
  // storage answers, or an ad showing at load would run on the defaults
  let storedSettings = settingsTools.normalize();
  let settings = { ...storedSettings, enabled: false };
  let loaded = false;
  let playerPage = true;
  let desiredRate = settings.defaultSpeed;
  let overrideRate = null;
  let adShowing = false;
  let adMaxRate = settingsTools.maxSpeed;
  let platform = "HTML5 video";
  let toastHost = null;
  let toastText = null;
  let toastTimer = null;

  function stateFor(video) {
    let state = videoStates.get(video);
    if (!state) {
      state = {
        pendingRate: null,
        lastWrite: null,
        loadedAt: 0,
        playbackEventAt: 0,
        conflicts: 0,
        lastConflictAt: 0,
      };
      videoStates.set(video, state);
    }
    return state;
  }

  function isVideo(target) {
    return Boolean(target && target.localName === "video");
  }

  // media events do not bubble, so listen in the capture phase. videos inside
  // shadow roots stay invisible to this, which is an accepted gap
  function onVideoEvent(types, listener) {
    for (const type of types) {
      document.addEventListener(
        type,
        (event) => {
          if (isVideo(event.target)) {
            listener(event.target, type);
          }
        },
        true,
      );
    }
  }

  function listVideos() {
    return Array.from(document.querySelectorAll("video"));
  }

  function sameRate(a, b) {
    return Math.abs(a - b) < rateEpsilon;
  }

  function targetRate() {
    return overrideRate === null ? desiredRate : overrideRate;
  }

  function writeRate(video, rate) {
    if (sameRate(video.playbackRate, rate)) {
      return;
    }

    const state = stateFor(video);
    state.pendingRate = rate;
    state.lastWrite = rate;

    try {
      video.playbackRate = rate;
    } catch {
      state.pendingRate = null;
    }
  }

  function syncVideo(video) {
    if (settings.enabled) {
      writeRate(video, targetRate());

      // ad players often start a fresh element mid-ad, so muting happens per video
      if (overrideRate !== null && settings.adMute && !video.muted) {
        video.muted = true;
        mutedByUs.add(video);
      }
      return;
    }

    // switched off: only undo a speed WatchDash itself left on the element
    const state = videoStates.get(video);
    if (state && state.lastWrite !== null && sameRate(video.playbackRate, state.lastWrite)) {
      writeRate(video, 1);
    }
  }

  function syncAll() {
    for (const video of listVideos()) {
      syncVideo(video);
    }
  }

  // every ratechange is one of three things: the echo of our own write, the user
  // picking a speed in the site's own menu, or the player resetting it
  function onRateChange(video) {
    const state = stateFor(video);
    const rate = video.playbackRate;

    if (state.pendingRate !== null && sameRate(rate, state.pendingRate)) {
      state.pendingRate = null;
      return;
    }

    state.pendingRate = null;

    if (!settings.enabled || sameRate(rate, targetRate())) {
      return;
    }

    const now = Date.now();

    // players re-assert their own rate around loads, seeks and stalls. those
    // follow a click or key press often enough that user activation alone would
    // read them as a menu pick, and a menu pick never lands mid-seek
    const playerBusy =
      now - state.loadedAt < loadGraceMs ||
      now - state.playbackEventAt < playbackGraceMs ||
      video.seeking;

    if (overrideRate === null && !playerBusy && userIsActive()) {
      // follow the site's menu for this tab, but only our own controls save a site speed
      desiredRate = settingsTools.clampSpeed(rate, desiredRate);
      for (const other of listVideos()) {
        if (other !== video) {
          syncVideo(other);
        }
      }
      return;
    }

    if (now - state.lastConflictAt > conflictForgiveMs) {
      state.conflicts = 0;
    }

    state.lastConflictAt = now;

    // a player that keeps resetting wins after a few rounds instead of a write war
    if (state.conflicts >= conflictLimit) {
      return;
    }

    state.conflicts += 1;
    writeRate(video, targetRate());
  }

  function userIsActive() {
    return Boolean(navigator.userActivation && navigator.userActivation.isActive);
  }

  function setSpeed(rate) {
    // the page's own hotkeys already do nothing while off, and so do these
    if (!settings.enabled) {
      return;
    }

    desiredRate = settingsTools.clampSpeed(rate, desiredRate);

    if (settings.rememberSiteSpeed) {
      saveSiteSpeed(desiredRate);
    }

    for (const video of listVideos()) {
      stateFor(video).conflicts = 0;
      syncVideo(video);
    }

    toast(overrideRate === null ? formatRate(desiredRate) : `${formatRate(desiredRate)} after the ad`);
  }

  // site modules only report whether an ad is on screen; the core owns the speed
  // and sound so every site restores them the same way
  function setAd(showing, maxRate = settingsTools.maxSpeed) {
    if (showing === adShowing && maxRate === adMaxRate) {
      return;
    }

    adShowing = showing;
    adMaxRate = maxRate;
    applyAd();
  }

  function applyAd() {
    const speeding = adShowing && settings.enabled && settings.adSpeedup;
    const next = speeding ? Math.min(settings.adSpeed, adMaxRate) : null;

    // ads often share the content's element, so each side gets its own rounds
    if (next !== overrideRate) {
      for (const video of listVideos()) {
        stateFor(video).conflicts = 0;
      }
    }

    overrideRate = next;
    syncAll();

    if (!speeding || !settings.adMute) {
      for (const video of mutedByUs) {
        video.muted = false;
      }
      mutedByUs.clear();
    }
  }

  function runCommand(command) {
    if (command === "increase-speed") {
      setSpeed(desiredRate + settings.speedStep);
    } else if (command === "decrease-speed") {
      setSpeed(desiredRate - settings.speedStep);
    } else if (command === "reset-speed") {
      setSpeed(1);
    } else if (command === "toggle-enabled") {
      const next = settingsTools.normalize({ ...storedSettings, enabled: !storedSettings.enabled });
      chrome.storage.sync.set({ [settingsTools.storageKey]: next }).catch(() => {});
      toast(next.enabled ? "WatchDash on" : "WatchDash off");
    }
  }

  async function saveSiteSpeed(rate) {
    try {
      const key = settingsTools.siteSpeedsKey;
      const stored = await chrome.storage.local.get(key);
      const speeds = isPlainObject(stored[key]) ? stored[key] : {};
      await chrome.storage.local.set({ [key]: { ...speeds, [host]: rate } });
    } catch {
      // the extension was reloaded under this tab; nothing left to save into
    }
  }

  async function loadStoredState() {
    try {
      const [synced, local] = await Promise.all([
        chrome.storage.sync.get(settingsTools.storageKey),
        chrome.storage.local.get(settingsTools.siteSpeedsKey),
      ]);
      useSettings(synced[settingsTools.storageKey]);
      const speeds = local[settingsTools.siteSpeedsKey];
      const remembered =
        settings.rememberSiteSpeed && isPlainObject(speeds) ? speeds[host] : undefined;
      desiredRate = settingsTools.clampSpeed(remembered, settings.defaultSpeed);
    } catch {
      useSettings();
    }

    applyAd();
    notifySettings();
  }

  function useSettings(value) {
    storedSettings = settingsTools.normalize(value);
    loaded = true;
    resolveSettings();
  }

  function resolveSettings() {
    const applies = loaded && playerPage && !siteDisabled();
    settings = applies ? storedSettings : { ...storedSettings, enabled: false };
  }

  function setPlayerPage(next) {
    if (next === playerPage) {
      return;
    }

    playerPage = next;
    resolveSettings();
    applyAd();
    notifySettings();
  }

  function siteDisabled() {
    return storedSettings.disabledSites.some((site) => settingsTools.siteCovers(site, host));
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function onSettings(listener) {
    settingsListeners.push(listener);
  }

  function notifySettings() {
    for (const listener of settingsListeners) {
      listener(settings);
    }
  }

  function onKeyDown(event) {
    if (
      !settings.enabled ||
      !settings.hotkeys ||
      event.defaultPrevented ||
      event.isComposing ||
      (event.getModifierState && event.getModifierState("AltGraph")) ||
      isTyping(event)
    ) {
      return;
    }

    const match = hotkeyCommands.find(([setting]) => settingsTools.matchesHotkey(event, settings[setting]));
    // "=" is the unshifted "+" key, so the default binding takes both
    const command = match
      ? match[1]
      : settings.increaseKey === settingsTools.defaults.increaseKey && settingsTools.matchesHotkey(event, "key:=")
        ? "increase-speed"
        : null;

    if (!command || !hasVisibleVideo()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    runCommand(command);
  }

  function isTyping(event) {
    // composedPath reaches into shadow roots, where comment boxes often live
    const target = event.composedPath()[0];
    if (!target || typeof target.closest !== "function") {
      return false;
    }

    return (
      target.isContentEditable ||
      Boolean(target.closest("input, textarea, select, [contenteditable], [role='textbox']"))
    );
  }

  function hasVisibleVideo() {
    return listVideos().some((video) => {
      const rect = video.getBoundingClientRect();
      return (
        rect.width >= 200 &&
        rect.height >= 100 &&
        video.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      );
    });
  }

  function formatRate(rate) {
    return `${rate.toFixed(2).replace(/\.?0+$/, "")}x`;
  }

  function toast(text) {
    const container = document.fullscreenElement || document.documentElement;

    // children of a fullscreen <video> never render
    if (!container || isVideo(container)) {
      return;
    }

    if (!toastHost) {
      toastHost = document.createElement("watch-dash-toast");
      const shadow = toastHost.attachShadow({ mode: "closed" });
      shadow.innerHTML = `<style>
        div {
          position: fixed; top: 16px; left: 16px; z-index: 2147483647;
          padding: 6px 11px; border-radius: 6px;
          border: 1px solid rgba(255, 179, 64, 0.35);
          background: rgba(12, 11, 9, 0.88); color: #ffb340;
          font: 600 14px/1.3 ui-monospace, "Cascadia Mono", Menlo, monospace;
          font-variant-numeric: tabular-nums; letter-spacing: 0.02em;
          text-shadow: 0 0 10px rgba(255, 179, 64, 0.45);
          opacity: 0; transition: opacity 150ms ease; pointer-events: none;
        }
        div.on { opacity: 1; }
      </style><div role="status"></div>`;
      toastText = shadow.querySelector("div");
    }

    if (toastHost.parentNode !== container) {
      container.append(toastHost);
    }

    toastText.textContent = text;
    toastText.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastText.classList.remove("on"), toastMs);
  }

  function status() {
    const videos = listVideos();
    return {
      ok: true,
      host,
      platform,
      enabled: settings.enabled,
      siteDisabled: siteDisabled(),
      playerPage,
      rate: desiredRate,
      adActive: overrideRate !== null,
      videoCount: videos.length,
      ...playbackQuality(videos),
    };
  }

  // what the browser actually decodes, which is the honest answer to "am I
  // getting HD" since no site lets an extension force its stream quality
  function playbackQuality(videos) {
    const video = videos.filter((candidate) => candidate.videoWidth > 0).sort(
      (a, b) => Number(a.paused) - Number(b.paused) || b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight,
    )[0];

    if (!video) {
      return { resolution: null, droppedFrames: null };
    }

    const quality = typeof video.getVideoPlaybackQuality === "function" ? video.getVideoPlaybackQuality() : null;
    return {
      playbackRate: video.playbackRate,
      playbackState: video.ended ? "Ended" : video.paused ? "Paused" : video.readyState < 3 ? "Buffering" : "Playing",
      muted: video.muted,
      resolution: `${video.videoWidth}x${video.videoHeight}`,
      droppedFrames: quality ? quality.droppedVideoFrames : null,
    };
  }

  // replacing src can reset the rate between emptied and loadstart
  onVideoEvent(["emptied", "loadstart"], (video) => {
    const state = stateFor(video);
    state.loadedAt = Date.now();
    state.conflicts = 0;
  });

  onVideoEvent(["loadedmetadata", "play"], syncVideo);

  onVideoEvent(["seeking", "seeked", "waiting", "playing"], (video, type) => {
    const state = stateFor(video);
    state.playbackEventAt = Date.now();

    // a reset per seek is the player's habit, not a write war, so each
    // seek gets a fresh set of rounds like a new source does
    if (type === "seeking") {
      state.conflicts = 0;
    }
  });

  onVideoEvent(["ratechange"], onRateChange);

  window.addEventListener("keydown", onKeyDown, true);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[settingsTools.storageKey]) {
      useSettings(changes[settingsTools.storageKey].newValue);
      applyAd();
      notifySettings();
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !message || typeof message.type !== "string") {
      return false;
    }

    // a video in a child frame should answer before an empty parent page
    if ((message.videoOnly || window !== window.top) && !listVideos().length) {
      return false;
    }

    if (message.type === "watch-dash:set-speed" && typeof message.rate === "number") {
      setSpeed(message.rate);
    } else if (message.type === "watch-dash:command" && commands.includes(message.command)) {
      runCommand(message.command);
    } else if (message.type !== "watch-dash:status") {
      return false;
    }

    sendResponse(status());
    return false;
  });

  root.WatchDash = Object.freeze({
    getSettings: () => settings,
    onSettings,
    setAd,
    setPlayerPage,
    setPlatform: (name) => {
      platform = name;
    },
    toast,
    onVideoEvent,
  });

  loadStoredState();
})(globalThis);
