(function watchDashContent(root) {
  const defaults = root.WatchDashDefaults;
  const settingsTools = root.WatchDashSettings;
  const media = root.WatchDashMedia;
  const automation = root.WatchDashAutomation;
  const platforms = root.WatchDashPlatforms || [];
  const youtubeController = root.WatchDashYouTubeController || null;

  if (!defaults || !settingsTools || !media || !automation) {
    return;
  }

  if (root.WatchDashContentLoaded) {
    return;
  }

  root.WatchDashContentLoaded = true;

  const storageKey = defaults.storageKey;
  const storageWriteDelayMs = 500;
  const textFallbackCooldownMs = 2500;
  const automationMissCooldownMs = 5000;
  const minimumAutomationVideoWidth = 240;
  const minimumAutomationVideoHeight = 135;
  const minimumAutomationDurationSeconds = 120;
  const rateEpsilon = 0.001;
  const tickDelayMs = 250;
  const hiddenTickDelayMs = 1000;
  const hiddenAutomationIntervalMs = 5000;
  const rateFixDelayMs = 120;

  let storageReady = false;
  let settings = settingsTools.normalize();
  let currentPlatform = detectPlatform();
  let lastAction = null;
  let lastActionAt = 0;
  let scheduled = false;
  let rateFixTimer = null;
  let lastDisplayedSpeed = null;
  let speedToastTimer = null;
  let adSpeedWasActive = false;
  let pendingStoredSettings = null;
  let settingsPersistTimer = null;
  let activeVideo = null;
  let lastTextFallbackScanAt = 0;
  let lastAutomationRunAt = 0;
  let observer = null;
  let observedRoot = null;

  const actionCooldowns = new Map();
  const actionDelays = automation.createDelayGate?.();
  const expectedRates = new WeakMap();
  let adSpeedRestoreRates = new WeakMap();

  function detectPlatform() {
    const host = location.hostname.replace(/^www\./, "").toLowerCase();
    const isRegisteredHost = platforms.some((platform) =>
      (platform.hostPatterns || []).some(
        (pattern) => host === pattern || host.endsWith(`.${pattern}`),
      ),
    );

    const detected = platforms.find((platform) => {
      const hostPatterns = platform.hostPatterns || [];
      const hostMatches = hostPatterns.some(
        (pattern) => host === pattern || host.endsWith(`.${pattern}`),
      );
      const hasDetector = typeof platform.detect === "function";

      // dynamic registration only reaches other hosts after a user grants access
      const detectorAllowed =
        hasDetector &&
        (hostPatterns.length > 0 || isLocalAddress(host) || !isRegisteredHost);

      if (!hostMatches && !detectorAllowed) {
        return false;
      }

      const detectorMatches = detectorAllowed && runPlatformDetector(platform);

      if (hasDetector && hostPatterns.length > 0) {
        return hostMatches && detectorMatches;
      }

      return hostMatches || detectorMatches;
    });

    if (detected) {
      return detected;
    }

    // the static manifest covers registered hosts and loopback; another host
    // only runs this bundle after explicit per-site activation in the popup
    if (!isRegisteredHost && !isLocalAddress(host) && media.listVideos().length) {
      return { id: "generic", label: "HTML5 video", actions: [] };
    }

    return null;
  }

  function isLocalAddress(host) {
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "[::1]" ||
      /^127(?:\.\d{1,3}){3}$/.test(host)
    );
  }

  function runPlatformDetector(platform) {
    try {
      return Boolean(
        platform.detect({
          document,
          host: location.hostname,
          path: location.pathname,
          url: location.href,
        }),
      );
    } catch (error) {
      return false;
    }
  }

  function loadSettings() {
    chrome.storage.sync.get([storageKey], (result) => {
      if (chrome.runtime.lastError) {
        console.warn(
          "WatchDash could not load settings:",
          chrome.runtime.lastError.message,
        );
        tick();
        return;
      }

      const storedSettings = result[storageKey];
      settings = settingsTools.normalize(storedSettings);
      storageReady = true;

      if (settingsTools.needsStorageMigration(storedSettings)) {
        writeSettingsToStorage(settings);
      }

      tick();
    });
  }

  function persistSettings(nextSettings) {
    applySettings(nextSettings);
    scheduleSettingsPersist();
  }

  function applySettings(nextSettings) {
    actionDelays?.clear();
    settings = settingsTools.normalize(nextSettings);
    storageReady = true;
    tick();
  }

  function scheduleSettingsPersist() {
    pendingStoredSettings = settings;

    if (settingsPersistTimer) {
      window.clearTimeout(settingsPersistTimer);
    }

    settingsPersistTimer = window.setTimeout(() => {
      settingsPersistTimer = null;
      flushSettingsPersist();
    }, storageWriteDelayMs);
  }

  function flushSettingsPersist() {
    if (!pendingStoredSettings) {
      return;
    }

    const nextSettings = pendingStoredSettings;
    pendingStoredSettings = null;
    writeSettingsToStorage(nextSettings);
  }

  function writeSettingsToStorage(nextSettings) {
    chrome.storage.sync.set(
      {
        [storageKey]: settingsTools.toStorageValue(nextSettings),
      },
      () => {
        if (chrome.runtime.lastError) {
          console.warn(
            "WatchDash could not save settings:",
            chrome.runtime.lastError.message,
          );
        }
      },
    );
  }

  function siteDisabled() {
    return settings.disabledOrigins.includes(location.origin);
  }

  function rememberedSpeed() {
    return settingsTools.speedFor(settings, location.origin, currentPlatform?.id);
  }

  function targetPlaybackSpeed() {
    if (!settings.speedControls) {
      return null;
    }

    return settingsTools.clampNumber(
      rememberedSpeed(),
      settings.minSpeed,
      settings.maxSpeed,
      1,
    );
  }

  function clampedAdSpeed() {
    return settingsTools.clampNumber(
      settings.youtubeAdSpeed,
      1,
      settings.maxSpeed,
      16,
    );
  }

  function applySpeed() {
    if (!storageReady || siteDisabled()) return;
    // unwind ad speed before any guard so disabling mid-ad never sticks at 16x
    if (adSpeedWasActive && !shouldUseYouTubeAdSpeed()) {
      restoreAdPlaybackRates(media.listVideos(), settings.enabled);
      adSpeedWasActive = false;
      adSpeedRestoreRates = new WeakMap();
    }

    if (!settings.enabled || !currentPlatform) {
      return;
    }

    const videos = media.listVideos();

    if (shouldUseYouTubeAdSpeed()) {
      captureAdSpeedRestoreRates(videos);
      applyPlaybackRate(videos, clampedAdSpeed(), true);
      adSpeedWasActive = true;
      return;
    }

    // background enforcement stays quiet so drift fixes do not spam toasts
    applyPlaybackRate(videos, targetPlaybackSpeed(), false);
  }

  function shouldUseYouTubeAdSpeed() {
    return Boolean(
      settings.youtubeAdSpeedup &&
      youtubeController &&
      currentPlatform &&
      currentPlatform.id === "youtube" &&
      youtubeController.isAdShowing(currentPlatform),
    );
  }

  function captureAdSpeedRestoreRates(videos) {
    for (const video of videos) {
      if (!adSpeedRestoreRates.has(video)) {
        adSpeedRestoreRates.set(video, {
          playbackRate: Number(video.playbackRate),
          defaultPlaybackRate: Number(video.defaultPlaybackRate),
        });
      }
    }
  }

  function restoreAdPlaybackRates(videos, enforceTargetSpeed) {
    if (videos.length === 0) {
      return;
    }

    const targetSpeed = enforceTargetSpeed ? targetPlaybackSpeed() : null;
    let displayedSpeed = null;
    let changed = false;

    for (const video of videos) {
      const savedRates = adSpeedRestoreRates.get(video);

      // elements created mid-ad have no pre-ad rate saved, so land them on 1x
      const playbackRate =
        targetSpeed !== null
          ? targetSpeed
          : savedRates && Number.isFinite(savedRates.playbackRate)
            ? savedRates.playbackRate
            : 1;
      const defaultPlaybackRate =
        targetSpeed !== null
          ? targetSpeed
          : savedRates && Number.isFinite(savedRates.defaultPlaybackRate)
            ? savedRates.defaultPlaybackRate
            : 1;

      if (displayedSpeed === null) {
        displayedSpeed = playbackRate;
      }

      if (Math.abs(Number(video.playbackRate) - playbackRate) > rateEpsilon) {
        video.playbackRate = playbackRate;
        changed = true;
      }

      if (
        Number.isFinite(Number(video.defaultPlaybackRate)) &&
        Math.abs(Number(video.defaultPlaybackRate) - defaultPlaybackRate) >
          rateEpsilon
      ) {
        video.defaultPlaybackRate = defaultPlaybackRate;
      }

      rememberExpectedRates(video);
    }

    if (
      changed &&
      displayedSpeed !== null &&
      lastDisplayedSpeed !== displayedSpeed
    ) {
      showSpeedToast(displayedSpeed);
      lastDisplayedSpeed = displayedSpeed;
    }
  }

  function applyPlaybackRate(videos, speed, announce) {
    if (!Number.isFinite(speed)) {
      return;
    }

    let changed = false;

    for (const video of videos) {
      if (Math.abs(video.playbackRate - speed) > rateEpsilon) {
        video.playbackRate = speed;
        changed = true;
      }

      if (
        Number.isFinite(video.defaultPlaybackRate) &&
        Math.abs(video.defaultPlaybackRate - speed) > rateEpsilon
      ) {
        video.defaultPlaybackRate = speed;
        changed = true;
      }

      rememberExpectedRates(video);
    }

    if (
      changed &&
      announce &&
      videos.length > 0 &&
      lastDisplayedSpeed !== speed
    ) {
      showSpeedToast(speed);
      lastDisplayedSpeed = speed;
    }
  }

  function rememberExpectedRates(video) {
    expectedRates.set(video, {
      playbackRate: Number(video.playbackRate),
      defaultPlaybackRate: Number(video.defaultPlaybackRate),
    });
  }

  function handleRateChange(event) {
    if (!storageReady || siteDisabled()) return;
    const video = event && event.target;

    if (!video || video.tagName !== "VIDEO") {
      return;
    }

    if (!settings.enabled || !currentPlatform) {
      return;
    }

    if (
      !adSpeedWasActive &&
      !shouldUseYouTubeAdSpeed() &&
      !settings.speedControls
    ) {
      return;
    }

    const expected = expectedRates.get(video);

    if (!expected) {
      return;
    }

    const playbackDrifted =
      Number.isFinite(expected.playbackRate) &&
      Math.abs(Number(video.playbackRate) - expected.playbackRate) >
        rateEpsilon;
    const defaultDrifted =
      Number.isFinite(expected.defaultPlaybackRate) &&
      Number.isFinite(Number(video.defaultPlaybackRate)) &&
      Math.abs(
        Number(video.defaultPlaybackRate) - expected.defaultPlaybackRate,
      ) > rateEpsilon;

    if (playbackDrifted || defaultDrifted) {
      scheduleRateFix();
    }
  }

  function scheduleRateFix() {
    if (rateFixTimer) {
      return;
    }

    rateFixTimer = window.setTimeout(() => {
      rateFixTimer = null;
      tick();
    }, rateFixDelayMs);
  }

  function handleVideoEvent(event) {
    if (event && event.target && event.target.tagName === "VIDEO") {
      scheduleRecoveryTick();
    }
  }

  function applyQualityTarget(video) {
    if (!settings.enabled || !currentPlatform) {
      return;
    }

    if (!video) {
      return;
    }

    if (currentPlatform.id === "youtube" && youtubeController) {
      youtubeController.applyQualityTarget(currentPlatform, settings);
    }
  }

  function runAutomation(video) {
    if (!settings.enabled || !currentPlatform || !currentPlatform.actions) {
      actionDelays?.clear();
      return;
    }

    if (!currentPlatform.actions.some((action) => settings[action.setting])) {
      return;
    }

    // no selector scans off the watch surface or without a real video
    if (!video || !isPlaybackSurface(video)) {
      return;
    }

    const now = Date.now();
    const allowTextFallback =
      now - lastTextFallbackScanAt >= textFallbackCooldownMs;

    if (allowTextFallback) {
      lastTextFallbackScanAt = now;
    }

    const selectorRoots = getSelectorRoots(video);
    const selectorQueryCache =
      typeof WeakMap === "function" ? new WeakMap() : null;

    for (const action of currentPlatform.actions) {
      if (!settings[action.setting]) {
        actionDelays?.clear(action.id);
        continue;
      }

      const { delayMs, cooldownMs } = settingsTools.actionTiming(settings, action);
      const previousClickAt = actionCooldowns.get(action.id) || 0;

      if (now - previousClickAt < cooldownMs) {
        continue;
      }

      const target = automation.findActionTarget(action, {
        allowTextFallback,
        selectorRoots,
        queryCache: selectorQueryCache,
        textFallbackRoot: getTextFallbackRoot(video),
      });
      if (!target) {
        const fallbackEligible = action.type === "adSkip" && youtubeController?.isAdShowing(currentPlatform);
        if (fallbackEligible && actionDelays && !actionDelays.ready(action.id, video, now, delayMs)) continue;
        if (!fallbackEligible) actionDelays?.clear(action.id);
        // misses back off so idle watch pages do not rescan every tick
        actionCooldowns.set(
          action.id,
          now + automationMissCooldownMs - cooldownMs,
        );

        const fallbackAction = runAutomationFallback(action, video);

        if (fallbackAction) {
          actionCooldowns.set(action.id, now);
          lastAction = fallbackAction;
          lastActionAt = now;
          break;
        }

        continue;
      }

      if (!shouldRunAction(action, target, video)) {
        actionDelays?.clear(action.id);
        continue;
      }

      if (actionDelays && !actionDelays.ready(action.id, target, now, delayMs)) continue;
      actionDelays?.clear(action.id);
      actionCooldowns.set(action.id, now);
      automation.clickElement(target);
      lastAction = action.label;
      lastActionAt = now;
      break;
    }
  }

  function runAutomationFallback(action, video) {
    if (
      action.type === "adSkip" &&
      currentPlatform &&
      currentPlatform.id === "youtube" &&
      youtubeController &&
      typeof youtubeController.jumpForwardThroughAd === "function"
    ) {
      return youtubeController.jumpForwardThroughAd(
        currentPlatform,
        settings,
        video,
      );
    }

    return null;
  }

  function shouldRunAction(action, target, video) {
    if (action.type === "adSkip") {
      return (
        currentPlatform &&
        currentPlatform.id === "youtube" &&
        isPlaybackSurface(video) &&
        Boolean(video) &&
        youtubeController &&
        youtubeController.isAdShowing(currentPlatform)
      );
    }

    if (action.type !== "nextEpisode") {
      return isPlaybackSurface(video) && isMeaningfulAutomationVideo(video);
    }

    if (!isPlaybackSurface(video)) {
      return false;
    }

    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return false;
    }

    if (video.ended) {
      return true;
    }

    const progress = video.currentTime / video.duration;
    const remainingSeconds = video.duration - video.currentTime;
    const minProgressBeforeEnded = Number.isFinite(
      action.minProgressBeforeEnded,
    )
      ? action.minProgressBeforeEnded
      : 0.999;
    const maxRemainingSecondsBeforeEnded = Number.isFinite(
      action.maxRemainingSecondsBeforeEnded,
    )
      ? action.maxRemainingSecondsBeforeEnded
      : 1;

    // a deliberate pause near the end must not trigger the click
    return (
      Boolean(target) &&
      !video.paused &&
      !video.seeking &&
      progress >= minProgressBeforeEnded &&
      remainingSeconds <= maxRemainingSecondsBeforeEnded
    );
  }

  function isPlaybackSurface(video) {
    if (!currentPlatform) {
      return false;
    }

    const patterns =
      currentPlatform.watchUrlPatterns ||
      (currentPlatform.watchUrlPattern
        ? [currentPlatform.watchUrlPattern]
        : []);

    if (
      patterns.some((pattern) => pathMatchesPattern(location.pathname, pattern))
    ) {
      return true;
    }

    return Boolean(
      currentPlatform.allowVideoSurfaceFallback &&
      isMeaningfulAutomationVideo(video),
    );
  }

  function getSelectorRoots(video) {
    const roots = [];
    const textRoot = getTextFallbackRoot(video);

    if (textRoot) {
      roots.push(textRoot);
    }

    roots.push(document);
    return roots;
  }

  function getTextFallbackRoot(video) {
    if (!video || typeof video.closest !== "function") {
      return null;
    }

    return (
      video.closest(
        [
          "#movie_player",
          ".html5-video-player",
          "[data-uia='video-canvas']",
          "[data-uia='player']",
          "[data-testid*='player']",
          "[class*='player']",
          "main",
          "section",
        ].join(", "),
      ) ||
      video.parentElement ||
      null
    );
  }

  function pathMatchesPattern(pathname, pattern) {
    const path = String(pathname || "/");
    const value = String(pattern || "").trim();

    if (!value) {
      return false;
    }

    if (value.endsWith("-")) {
      return path.startsWith(value);
    }

    if (value.endsWith("/")) {
      return path === value.slice(0, -1) || path.startsWith(value);
    }

    return path === value || path.startsWith(`${value}/`);
  }

  function isMeaningfulAutomationVideo(video) {
    if (!video) {
      return false;
    }

    let rect;
    try {
      rect = video.getBoundingClientRect();
    } catch (error) {
      return false;
    }

    if (
      rect.width < minimumAutomationVideoWidth ||
      rect.height < minimumAutomationVideoHeight
    ) {
      return false;
    }

    const duration = Number(video.duration);
    return (
      !Number.isFinite(duration) ||
      duration >= minimumAutomationDurationSeconds ||
      Number(video.currentTime) >= 30
    );
  }

  function changeSpeed(delta) {
    const targetSpeed = settingsTools.clampNumber(
      rememberedSpeed() + delta,
      settings.minSpeed,
      settings.maxSpeed,
      1,
    );
    showSpeedToast(targetSpeed);
    persistSettings(settingsTools.rememberSpeed(settings, targetSpeed, location.origin, currentPlatform?.id));
  }

  function handleCommand(command) {
    if (!currentPlatform || siteDisabled()) {
      return;
    }

    if (command === "increase-speed") {
      changeSpeed(settings.speedStep);
      return;
    }

    if (command === "decrease-speed") {
      changeSpeed(-settings.speedStep);
      return;
    }

    if (command === "reset-speed") {
      showSpeedToast(1);
      persistSettings(settingsTools.rememberSpeed(settings, 1, location.origin, currentPlatform?.id));
      return;
    }

    if (command === "toggle-autopilot") {
      persistSettings(
        Object.assign({}, settings, { enabled: !settings.enabled }),
      );
    }
  }

  function handleHotkey(event) {
    if (
      !storageReady ||
      !settings.enabled ||
      !settings.hotkeys ||
      siteDisabled() ||
      !currentPlatform ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.repeat
    ) {
      return;
    }

    if (isEditableTarget(event)) {
      return;
    }

    for (const [binding, command] of [
      [settings.increaseHotkey, "increase-speed"],
      [settings.decreaseHotkey, "decrease-speed"],
      [settings.resetHotkey, "reset-speed"],
    ]) {
      if (settingsTools.matchesHotkey(event, binding)) {
        event.preventDefault();
        handleCommand(command);
        return;
      }
    }
  }

  function hasLiveActiveVideo(video) {
    return Boolean(video) && video.isConnected !== false;
  }

  function getStatus() {
    const video = hasLiveActiveVideo(activeVideo)
      ? activeVideo
      : media.findActiveVideo();
    const quality = media.getPlaybackQuality(video);

    return {
      platform: currentPlatform ? currentPlatform.id : "unknown",
      platformLabel: currentPlatform ? currentPlatform.label : "Unknown",
      playbackSettingsUrl: currentPlatform
        ? currentPlatform.playbackSettingsUrl || null
        : null,
      platformFeatures: currentPlatform ? currentPlatform.features || {} : {},
      actionSettings: currentPlatform
        ? (currentPlatform.actions || []).map((action) => action.setting)
        : [],
      actionControls: currentPlatform
        ? actionControls(currentPlatform.actions || [])
        : [],
      enabled: settings.enabled,
      targetSpeed: rememberedSpeed(),
      siteDisabled: siteDisabled(),
      activeSpeed: video ? Math.round(video.playbackRate * 100) / 100 : null,
      youtubeAdShowing:
        currentPlatform && currentPlatform.id === "youtube" && youtubeController
          ? youtubeController.isAdShowing(currentPlatform)
          : false,
      youtubeQuality:
        currentPlatform && currentPlatform.id === "youtube" && youtubeController
          ? youtubeController.getQualityStatus(currentPlatform)
          : null,
      videoWidth: video && video.videoWidth ? video.videoWidth : null,
      videoHeight: video && video.videoHeight ? video.videoHeight : null,
      qualityTargetHeight: settings.qualityTargetHeight,
      qualityTargetMet:
        video && video.videoHeight
          ? video.videoHeight >= settings.qualityTargetHeight
          : null,
      droppedVideoFrames: quality ? quality.droppedVideoFrames : null,
      totalVideoFrames: quality ? quality.totalVideoFrames : null,
      lastAction,
      lastActionAt,
      url: location.href,
    };
  }

  function actionControls(actions) {
    const controls = [];
    const seen = new Set();

    for (const action of actions) {
      if (!action.setting || seen.has(action.setting)) {
        continue;
      }

      seen.add(action.setting);
      controls.push({
        setting: action.setting,
        label: action.label || action.setting,
        controlLabel: action.controlLabel || action.label || action.setting,
      });
    }

    return controls;
  }

  function isTabHidden() {
    return document.visibilityState === "hidden";
  }

  function tick() {
    const hidden = isTabHidden();

    currentPlatform = detectPlatform();
    if (!storageReady || siteDisabled()) { actionDelays?.clear(); return; }
    activeVideo = media.findActiveVideo();
    refreshObserver(activeVideo);
    applySpeed();

    if (!hidden) {
      applyQualityTarget(activeVideo);
      runAutomation(activeVideo);
      lastAutomationRunAt = Date.now();
      return;
    }

    // hidden tabs still enforce rate policy but scan automation rarely
    if (Date.now() - lastAutomationRunAt >= hiddenAutomationIntervalMs) {
      runAutomation(activeVideo);
      lastAutomationRunAt = Date.now();
    }
  }

  function getObserverRoot(video) {
    return getTextFallbackRoot(video) || document.documentElement;
  }

  function refreshObserver(video) {
    if (!observer) {
      return;
    }

    const nextRoot = getObserverRoot(video);
    if (nextRoot === observedRoot) {
      return;
    }

    if (typeof observer.disconnect === "function") {
      observer.disconnect();
    }
    observedRoot = nextRoot;
    observer.observe(observedRoot, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: [
        "aria-label",
        "class",
        "data-automation-id",
        "data-test-id",
        "data-testid",
        "data-uia",
        "role",
        "style",
        "title",
      ],
    });
  }

  function scheduleTick() {
    if (scheduled) {
      return;
    }

    scheduled = true;
    window.setTimeout(
      () => {
        scheduled = false;
        tick();
      },
      isTabHidden() ? hiddenTickDelayMs : tickDelayMs,
    );
  }

  function scheduleRecoveryTick() {
    if (!scheduled) {
      scheduleTick();
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return false;
    }

    if (!isTrustedSender(sender)) {
      return false;
    }

    if (message.type === "watch-dash:get-status") {
      tick();
      sendResponse({ ok: true, settings, status: getStatus() });
      return true;
    }

    if (message.type === "watch-dash:set-settings") {
      if (!settingsTools.isSettingsPayload(message.settings)) {
        sendResponse({
          ok: false,
          error: "invalid-settings",
          settings,
          status: getStatus(),
        });
        return true;
      }

      if (
        Number(message.settings.targetSpeed) !== Number(settings.targetSpeed)
      ) {
        showSpeedToast(
          settingsTools.clampNumber(
            message.settings.targetSpeed,
            settings.minSpeed,
            settings.maxSpeed,
            1,
          ),
        );
      }

      applySettings(message.settings);
      sendResponse({ ok: true, settings, status: getStatus() });
      return true;
    }

    if (message.type === "watch-dash:command") {
      handleCommand(message.command);
      sendResponse({ ok: true, settings, status: getStatus() });
      return true;
    }

    return false;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes[storageKey]) {
      return;
    }

    settings = settingsTools.normalize(changes[storageKey].newValue);
    storageReady = true;
    tick();
  });

  document.addEventListener("keydown", handleHotkey, true);
  document.addEventListener("ratechange", handleRateChange, true);
  document.addEventListener("play", handleVideoEvent, true);
  document.addEventListener("loadedmetadata", handleVideoEvent, true);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);
  window.addEventListener("popstate", scheduleRecoveryTick);
  window.addEventListener("hashchange", scheduleRecoveryTick);

  observer = new MutationObserver(scheduleTick);
  refreshObserver(null);

  window.setInterval(scheduleRecoveryTick, 1000);
  loadSettings();

  function handleVisibilityChange() {
    // timers throttle while hidden, so catch up as soon as the tab returns
    if (!isTabHidden()) {
      scheduleRecoveryTick();
    }
  }

  function handlePageShow() {
    // covers bfcache restores where pending timers may have been dropped
    scheduleRecoveryTick();
  }

  function handlePageHide() {
    flushSettingsPersist();

    if (settingsPersistTimer) {
      window.clearTimeout(settingsPersistTimer);
      settingsPersistTimer = null;
    }

    if (speedToastTimer) {
      window.clearTimeout(speedToastTimer);
      speedToastTimer = null;
    }

    if (rateFixTimer) {
      window.clearTimeout(rateFixTimer);
      rateFixTimer = null;
    }
  }

  function showSpeedToast(speed) {
    const toast = getSpeedToast();
    const value = settingsTools.clampNumber(
      speed,
      settings.minSpeed,
      settings.maxSpeed,
      1,
    );

    toast.querySelector("[data-watch-dash-speed-value]").textContent =
      `${value.toFixed(2)}×`;
    toast.classList.add("watch-dash-speed-toast--visible");

    if (speedToastTimer) {
      window.clearTimeout(speedToastTimer);
    }

    speedToastTimer = window.setTimeout(() => {
      toast.classList.remove("watch-dash-speed-toast--visible");
    }, 900);
  }

  function getSpeedToast() {
    let toast = document.getElementById("watch-dash-speed-toast");
    if (toast) {
      return toast;
    }

    injectSpeedToastStyles();
    toast = document.createElement("div");
    toast.id = "watch-dash-speed-toast";
    toast.className = "watch-dash-speed-toast";
    toast.setAttribute("aria-live", "polite");

    const content = document.createElement("div");
    const label = document.createElement("div");
    label.className = "watch-dash-speed-toast__label";
    label.textContent = "Speed";

    const value = document.createElement("div");
    value.className = "watch-dash-speed-toast__value";
    value.dataset.watchDashSpeedValue = "";
    value.textContent = "1.00×";

    content.append(label, value);
    toast.append(content);
    document.documentElement.appendChild(toast);
    return toast;
  }

  function isEditableTarget(event) {
    const path =
      typeof event.composedPath === "function"
        ? event.composedPath()
        : [event.target];

    return path.some((node) => {
      if (!node || node === window || node === document) {
        return false;
      }

      const tagName = node.tagName ? node.tagName.toLowerCase() : "";
      return (
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        node.isContentEditable ||
        (node.getAttribute && node.getAttribute("role") === "textbox")
      );
    });
  }

  function isTrustedSender(sender) {
    return Boolean(sender && sender.id === chrome.runtime.id);
  }

  function injectSpeedToastStyles() {
    if (document.getElementById("watch-dash-speed-toast-style")) {
      return;
    }

    const style = document.createElement("style");
    style.id = "watch-dash-speed-toast-style";
    style.textContent = `
      .watch-dash-speed-toast {
        position: fixed;
        left: 50%;
        top: 12vh;
        z-index: 2147483647;
        display: grid;
        grid-template-columns: minmax(0, auto);
        align-items: center;
        min-width: 104px;
        padding: 9px 16px 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        background: rgba(18, 21, 26, 0.94);
        color: #e8ebef;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3), 0 12px 32px rgba(0, 0, 0, 0.35);
        font: 13px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
        opacity: 0;
        transform: translate(-50%, -6px) scale(0.97);
        transition: opacity 120ms cubic-bezier(0.215, 0.61, 0.355, 1), transform 120ms cubic-bezier(0.215, 0.61, 0.355, 1);
      }

      .watch-dash-speed-toast--visible {
        opacity: 1;
        transform: translate(-50%, 0) scale(1);
        transition-duration: 150ms;
      }

      @media (prefers-reduced-motion: reduce) {
        .watch-dash-speed-toast {
          transition: none;
        }
      }

      .watch-dash-speed-toast__label {
        color: #a9b1bb;
        font-size: 12px;
        font-weight: 500;
      }

      .watch-dash-speed-toast__value {
        margin-top: 1px;
        color: #f4f8ff;
        font-size: 26px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }

    `;
    document.documentElement.appendChild(style);
  }
})(globalThis);
