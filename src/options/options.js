(function watchDashOptions(root) {
  const defaults = root.WatchDashDefaults;
  const settingsTools = root.WatchDashSettings;
  const platforms = Array.isArray(root.WatchDashPlatforms)
    ? root.WatchDashPlatforms
    : [];
  const storageKey = defaults.storageKey;
  const qualityTargets = settingsTools.qualityTargets;
  const storageWriteDelayMs = 500;
  const resetDefaultLabel = "Reset to defaults";
  const resetArmedLabel = "Confirm reset";
  const featureLabels = {
    youtubeQualityControls: "Quality target",
    youtubeAdControls: "Ad tools",
  };
  const hostlessNotes = { jellyfin: "detected via app signals" };

  let settings = settingsTools.normalize();
  let pendingStoredSettings = null;
  let settingsPersistTimer = null;
  let settingInputs = [];
  let capabilityChips = [];
  let resetArmed = false;
  let storageReady = false;
  let pendingSavedCallback = null;
  let settingsRevision = 0;

  const elements = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    collectElements();
    buildPlatformCards();
    buildTimingControls();
    wireEvents();
    renderSettings();
    loadSettings();
    refreshCustomSites();
    if (root.WatchDashTelemetry)
      root.WatchDashTelemetry.onPreference((enabled) => {
        if (enabled) root.WatchDashTelemetry.count("screen_view", "settings");
      });
  }

  const timingInputs = [];

  function buildTimingControls() {
    const container = document.getElementById("actionTimings");
    for (const [id, name] of Object.entries({ "skip-intro": "Intro", "skip-recap": "Recap", "skip-credits": "Credits", "continue-playing": "Continue playing", "next-episode": "Next episode", "next-video": "YouTube next video", "skip-ad": "YouTube skip ad" })) {
      for (const field of ["delayMs", "cooldownMs"]) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "number";
        input.min = field === "delayMs" ? "0" : "500";
        input.max = field === "delayMs" ? "30000" : "120000";
        input.step = "100";
        input.inputMode = "numeric";
        input.placeholder = field === "delayMs" ? "0" : "Service default";
        input.id = `timing-${id}-${field}`;
        label.htmlFor = input.id;
        label.textContent = `${name} ${field === "delayMs" ? "delay" : "cooldown"} (ms)`;
        label.className = "field";
        label.appendChild(input);
        container.appendChild(label);
        timingInputs.push({id, field, input});
        input.addEventListener("change", () => {
          if (input.value && !validNumber(input)) return;
          const timing = { ...settings.actionTimings[id] };
          if (!input.value) delete timing[field];
          else timing[field] = Number(input.value);
          updateSettings({ actionTimings: { ...settings.actionTimings, [id]: timing } });
          flushSettingsPersist();
        });
      }
    }
  }

  function refreshCustomSites() {
    if (!root.WatchDashSiteAccess) return;
    const api = extensionApis();
    elements.customSites.replaceChildren();
    root.WatchDashSiteAccess.list(api, (sites, error) => {
      elements.siteAccessStatus.textContent = error || (sites.length ? "" : "No custom sites yet. To add one, open a video on that site and choose Enable on this site in the popup.");
      for (const site of sites || []) {
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = site.pattern;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Remove site";
        button.setAttribute("aria-label", `Remove ${site.pattern}`);
        button.addEventListener("click", () => {
          button.disabled = true;
          root.WatchDashSiteAccess.remove(api, site, (removed, message) => {
            if (removed) row.remove();
            else button.disabled = false;
            elements.siteAccessStatus.textContent = message;
          });
        });
        row.appendChild(name);
        row.appendChild(button);
        elements.customSites.appendChild(row);
      }
    });
  }

  function collectElements() {
    settingInputs = Array.from(
      document.querySelectorAll("input[data-setting]"),
    );

    for (const input of settingInputs) {
      elements[input.dataset.setting] = input;
    }

    for (const id of [
      "increaseHotkey",
      "decreaseHotkey",
      "resetHotkey",
      "customSites",
      "siteAccessStatus",
      "refreshSites",
      "disabledOrigins",
      "targetSpeed",
      "targetSpeedRange",
      "speedStep",
      "maxSpeed",
      "qualityTarget",
      "qualityTargetLabel",
      "clickCooldownMs",
      "youtubeAdSpeed",
      "platformList",
      "exportButton",
      "importButton",
      "resetDefaultsButton",
      "importExportText",
      "backupStatus",
      "cancelReset",
      "settingsStatus",
      "retrySettings",
      "telemetryEnabled",
      "telemetryStatus",
    ]) {
      elements[id] = document.getElementById(id);
    }
  }

  function wireEvents() {
    elements.refreshSites.addEventListener("click", refreshCustomSites);
    for (const key of ["increaseHotkey", "decreaseHotkey", "resetHotkey"]) {
      elements[key].addEventListener("change", () => {
        const value = elements[key].value.trim();
        const valid = !value || Boolean(settingsTools.parseHotkey(value));
        elements[key].setAttribute("aria-invalid", String(!valid));
        if (!valid) {
          showSettingsStatus("That shortcut was not saved. Write it like Alt+code:BracketRight or Alt+key:], or leave it blank to turn it off.", true, "invalid");
          return;
        }
        updateSettings({ [key]: value });
        flushSettingsPersist();
      });
    }
    elements.disabledOrigins.addEventListener("change", () => {
      const origins = elements.disabledOrigins.value.split(/\s+/).filter(Boolean);
      const valid = origins.length <= 20 && origins.every(origin => settingsTools.validOrigin(origin));
      elements.disabledOrigins.setAttribute("aria-invalid", String(!valid));
      if (!valid) {
        showSettingsStatus("Turned-off sites were not saved. Enter up to 20 origins like https://example.com, with no paths.", true, "invalid");
        return;
      }
      updateSettings({ disabledOrigins: origins });
      flushSettingsPersist();
    });
    for (const input of settingInputs) {
      input.addEventListener("change", () => {
        updateSettings({ [input.dataset.setting]: input.checked });
      });
    }

    elements.targetSpeed.addEventListener("change", () => {
      if (!validNumber(elements.targetSpeed)) return;
      updateSettings({ targetSpeed: Number(elements.targetSpeed.value) });
      flushSettingsPersist();
    });

    elements.targetSpeedRange.addEventListener("input", () => {
      updateSettings({ targetSpeed: Number(elements.targetSpeedRange.value) });
    });
    elements.targetSpeedRange.addEventListener("change", flushSettingsPersist);

    for (const id of ["speedStep", "maxSpeed", "clickCooldownMs"]) {
      elements[id].addEventListener("change", () => {
        if (!validNumber(elements[id])) return;
        updateSettings({ [id]: Number(elements[id].value) });
        flushSettingsPersist();
      });
    }

    elements.qualityTarget.addEventListener("input", () => {
      const index = Number(elements.qualityTarget.value);
      updateSettings({ qualityTargetHeight: qualityTargets[index] || 1080 });
    });
    elements.qualityTarget.addEventListener("change", flushSettingsPersist);

    elements.youtubeAdSpeed.addEventListener("change", () => {
      if (!validNumber(elements.youtubeAdSpeed)) return;
      updateSettings({
        youtubeAdSpeed: Number(elements.youtubeAdSpeed.value),
      });
      flushSettingsPersist();
    });

    elements.cancelReset.addEventListener("click", () => {
      disarmResetDefaults();
      showBackupStatus("Reset cancelled. Your settings are unchanged.", false);
      elements.resetDefaultsButton.focus();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && resetArmed) {
        disarmResetDefaults();
        showBackupStatus("Reset cancelled.", false);
        elements.resetDefaultsButton.focus();
      }
    });
    elements.retrySettings.addEventListener("click", () => {
      if (!storageReady) loadSettings();
      else flushSettingsPersist();
    });
    elements.importExportText.addEventListener("input", () => {
      elements.importExportText.setAttribute("aria-invalid", "false");
    });
    if (root.WatchDashTelemetry) {
      elements.telemetryEnabled.disabled = !root.WatchDashTelemetry.configured;
      root.WatchDashTelemetry.onPreference((enabled) => {
        elements.telemetryEnabled.checked = enabled;
      });
      elements.telemetryEnabled.addEventListener("change", () => {
        root.WatchDashTelemetry.setEnabled(
          elements.telemetryEnabled.checked,
        ).then((saved) => {
          elements.telemetryStatus.textContent = saved
            ? "Privacy preference saved."
            : "Could not save privacy preference. Collection stays off.";
        });
      });
    }
    elements.exportButton.addEventListener("click", runExport);
    elements.importButton.addEventListener("click", runImport);
    elements.resetDefaultsButton.addEventListener("click", handleResetDefaults);
    root.addEventListener("pagehide", flushSettingsPersist);
  }

  function loadSettings() {
    setStorageReady(false);
    showSettingsStatus("Loading preferences…", false, "loading");
    const api = extensionApis();
    if (!api) {
      setStorageReady(false);
      showSettingsStatus(
        "Open WatchDash as an extension to load and save preferences.",
        true,
      );
      renderSettings();
      return;
    }

    api.storage.sync.get([storageKey], (result) => {
      if (api.runtime.lastError) {
        setStorageReady(false);
        showSettingsStatus(
          "Could not load preferences. Retry before changing settings.",
          true,
        );
        reportError("storage_failed");
        renderSettings();
        return;
      }

      setStorageReady(true);
      showSettingsStatus(
        "Preferences loaded. Changes save automatically.",
        false,
      );
      const storedSettings = result[storageKey];
      settings = settingsTools.normalize(storedSettings);

      if (settingsTools.needsStorageMigration(storedSettings)) {
        writeSettingsToStorage(settings, () =>
          showBackupStatus("Preferences saved.", false),
        );
      }

      renderSettings();
    });
  }

  function updateSettings(partial) {
    if (!storageReady) return;
    const api = extensionApis();
    const previous = settings;
    settings = settingsTools.normalize(Object.assign({}, settings, partial));
    settingsRevision += 1;
    if (
      partial.maxSpeed !== undefined &&
      (previous.targetSpeed !== settings.targetSpeed ||
        previous.youtubeAdSpeed !== settings.youtubeAdSpeed)
    ) {
      showBackupStatus(
        "Target and ad speed were lowered to your new maximum.",
        false,
      );
    }
    renderSettings();

    if (api) {
      scheduleSettingsPersist();
    }
  }

  function scheduleSettingsPersist() {
    pendingStoredSettings = settings;
    showSettingsStatus("Saving preferences...", false);

    if (settingsPersistTimer) {
      root.clearTimeout(settingsPersistTimer);
    }

    settingsPersistTimer = root.setTimeout(() => {
      settingsPersistTimer = null;
      flushSettingsPersist();
    }, storageWriteDelayMs);
  }

  function flushSettingsPersist() {
    root.clearTimeout(settingsPersistTimer);
    settingsPersistTimer = null;
    if (!pendingStoredSettings) {
      return;
    }

    const nextSettings = pendingStoredSettings;
    pendingStoredSettings = null;
    writeSettingsToStorage(nextSettings);
  }

  function writeSettingsToStorage(nextSettings, onSaved) {
    root.clearTimeout(settingsPersistTimer);
    settingsPersistTimer = null;
    const api = extensionApis();
    if (!api || !storageReady) return;
    const revision = settingsRevision;
    if (onSaved) pendingSavedCallback = onSaved;
    api.storage.sync.set(
      { [storageKey]: settingsTools.toStorageValue(nextSettings) },
      () => {
        if (revision !== settingsRevision) return;
        if (api.runtime.lastError) {
          pendingStoredSettings = settings;
          showSettingsStatus(
            "Changes are not saved. Retry to keep these preferences.",
            true,
          );
          reportError("storage_failed");
          if (onSaved)
            showBackupStatus("Changes are not saved. Use Retry above.", true);
          return;
        }
        showSettingsStatus("Preferences saved.", false);
        if (pendingSavedCallback) {
          const callback = pendingSavedCallback;
          pendingSavedCallback = null;
          callback();
        }
      },
    );
  }

  function renderSettings() {
    for (const {id, field, input} of timingInputs) input.value = settings.actionTimings[id]?.[field] ?? "";
    for (const key of ["increaseHotkey", "decreaseHotkey", "resetHotkey"]) elements[key].value = settings[key];
    elements.disabledOrigins.value = settings.disabledOrigins.join("\n");
    for (const input of settingInputs) {
      input.checked = Boolean(settings[input.dataset.setting]);
    }

    elements.targetSpeed.min = settings.minSpeed;
    elements.targetSpeed.max = settings.maxSpeed;
    elements.targetSpeed.step = "0.01";
    elements.targetSpeed.value = settings.targetSpeed.toFixed(2);
    elements.targetSpeedRange.min = settings.minSpeed;
    elements.targetSpeedRange.max = settings.maxSpeed;
    elements.targetSpeedRange.step = "0.01";
    elements.targetSpeedRange.value = settings.targetSpeed;
    elements.speedStep.value = settings.speedStep.toFixed(2);
    elements.maxSpeed.value = settings.maxSpeed.toFixed(2);
    elements.qualityTarget.value = settingsTools.qualityTargetIndex(
      settings.qualityTargetHeight,
    );
    elements.qualityTarget.setAttribute(
      "aria-valuetext",
      settingsTools.qualityTargetText(settings.qualityTargetHeight),
    );
    elements.qualityTargetLabel.textContent = settingsTools.qualityTargetText(
      settings.qualityTargetHeight,
    );
    elements.clickCooldownMs.value = String(
      Math.round(settings.clickCooldownMs),
    );
    elements.youtubeAdSpeed.max = settings.maxSpeed;
    elements.youtubeAdSpeed.value = settings.youtubeAdSpeed.toFixed(2);
    renderRangeFill(elements.targetSpeedRange);
    renderRangeFill(elements.qualityTarget);
    renderCapabilityStates();
  }

  function renderRangeFill(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    const value = Number(input.value);
    const percent =
      Number.isFinite(min) && Number.isFinite(max) && max > min
        ? ((value - min) / (max - min)) * 100
        : 0;
    const clamped = Math.min(100, Math.max(0, percent));
    input.style.setProperty("--range-fill", `${clamped.toFixed(2)}%`);
  }

  function buildPlatformCards() {
    const fragment = document.createDocumentFragment();
    capabilityChips = [];

    for (const platform of platforms) {
      fragment.appendChild(buildPlatformCard(platform));
    }

    elements.platformList.appendChild(fragment);
  }

  function buildPlatformCard(platform) {
    const card = document.createElement("article");
    card.className = "platform-card";

    const head = document.createElement("header");
    const heading = document.createElement("h3");
    heading.textContent = platform.label;
    const hostLine = document.createElement("span");
    hostLine.className = "host-line";
    hostLine.textContent = hostText(platform);
    head.appendChild(heading);
    head.appendChild(hostLine);

    const list = document.createElement("ul");
    list.className = "capability-list";

    for (const action of platform.actions) {
      list.appendChild(
        capabilityItem(
          action.controlLabel || action.label,
          action.setting,
          cooldownText(action.cooldownMs),
        ),
      );
    }

    for (const key of Object.keys(platform.features || {})) {
      const dynamic =
        typeof defaults.defaultSettings[key] === "boolean" &&
        Object.prototype.hasOwnProperty.call(defaults.defaultSettings, key);
      list.appendChild(
        capabilityItem(featureLabels[key] || key, dynamic ? key : null, ""),
      );
    }

    card.appendChild(head);
    card.appendChild(list);
    return card;
  }

  function capabilityItem(labelText, settingKey, title) {
    const item = document.createElement("li");
    item.className = "cap";

    if (title) {
      item.title = title;
    }

    const name = document.createElement("span");
    name.textContent = labelText;
    item.appendChild(name);

    const state = document.createElement("span");
    state.className = "cap-state";
    item.appendChild(state);

    capabilityChips.push({
      element: item,
      stateElement: state,
      setting: settingKey,
    });
    return item;
  }

  function renderCapabilityStates() {
    for (const chip of capabilityChips) {
      if (!chip.setting) {
        chip.element.dataset.state = "info";
        chip.stateElement.textContent = "built in";
        continue;
      }

      const on = Boolean(settings[chip.setting]);
      chip.element.dataset.state = on ? "on" : "off";
      chip.stateElement.textContent = on ? "on" : "off";
    }
  }

  function hostText(platform) {
    const hosts = platform.hostPatterns || [];

    if (hosts.length === 0) {
      return hostlessNotes[platform.id] || "detector-based";
    }

    const rest = hosts.length - 1;
    return rest > 0 ? `${hosts[0]} +${rest} more` : hosts[0];
  }

  function cooldownText(cooldownMs) {
    if (!cooldownMs || cooldownMs <= 0) {
      return "";
    }

    return cooldownMs >= 1000
      ? `cooldown ${Math.round(cooldownMs / 1000)}s`
      : `cooldown ${cooldownMs}ms`;
  }

  function runExport() {
    const exportedText = settingsTools.toExportText(settings);
    elements.importExportText.value = exportedText;
    elements.importExportText.focus();
    elements.importExportText.select();

    copyTextToClipboard(exportedText, (copied) => {
      showBackupStatus(
        copied
          ? "Settings exported to the box and copied to your clipboard."
          : "Settings exported to the box. Copying failed, so copy them by hand.",
        false,
      );
    });
  }

  function runImport() {
    if (!storageReady) return;
    let imported;

    try {
      imported = settingsTools.parseImportedSettings(
        elements.importExportText.value,
      );
    } catch (error) {
      elements.importExportText.setAttribute("aria-invalid", "true");
      reportError("validation_failed");
      showBackupStatus(
        error && error.message ? error.message : "Import did not work. Paste a WatchDash settings export and try again.",
        true,
      );
      return;
    }

    disarmResetDefaults();
    elements.importExportText.setAttribute("aria-invalid", "false");
    settings = imported;
    settingsRevision += 1;
    renderSettings();
    pendingStoredSettings = null;
    writeSettingsToStorage(settings, () =>
      showBackupStatus("Preferences saved.", false),
    );
  }

  function handleResetDefaults() {
    if (!storageReady) return;
    if (resetArmed) {
      performResetDefaults();
      return;
    }
    resetArmed = true;
    elements.resetDefaultsButton.textContent = resetArmedLabel;
    elements.resetDefaultsButton.classList.add("danger");
    elements.cancelReset.hidden = false;
    showBackupStatus(
      "Reset replaces all preferences with defaults. Confirm or cancel.",
      false,
    );
  }

  function disarmResetDefaults() {
    resetArmed = false;
    elements.resetDefaultsButton.textContent = resetDefaultLabel;
    elements.resetDefaultsButton.classList.remove("danger");
    elements.cancelReset.hidden = true;
  }

  function performResetDefaults() {
    disarmResetDefaults();
    settings = settingsTools.normalize({});
    settingsRevision += 1;
    renderSettings();
    pendingStoredSettings = null;
    writeSettingsToStorage(settings, () =>
      showBackupStatus("Preferences saved.", false),
    );
  }

  function copyTextToClipboard(text, callback) {
    const clipboard = root.navigator && root.navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === "function") {
      clipboard.writeText(text).then(
        () => callback(true),
        () => callback(false),
      );
      return;
    }

    callback(legacyCopySelection());
  }

  function legacyCopySelection() {
    try {
      return document.execCommand("copy");
    } catch (error) {
      return false;
    }
  }

  function showBackupStatus(message, isError) {
    elements.backupStatus.textContent = message;
    elements.backupStatus.classList.toggle("error", Boolean(isError));
  }

  // state "invalid" is a field problem, so it gets the error colour without Retry
  function showSettingsStatus(message, isError, state) {
    elements.settingsStatus.textContent = message;
    elements.settingsStatus.dataset.state = state || "";
    elements.settingsStatus.classList.toggle("error", Boolean(isError));
    if (!isError && document.activeElement === elements.retrySettings)
      elements.settingsStatus.focus();
    elements.retrySettings.hidden = !isError || state === "invalid";
  }

  function setStorageReady(ready) {
    storageReady = ready;
    for (const input of document.querySelectorAll(
      "input:not(#telemetryEnabled), [data-speed], #importButton, #resetDefaultsButton, #exportButton, #decrease, #increase, #reset",
    ))
      input.disabled = !ready;
  }

  function validNumber(input) {
    if (input.value.trim() && Number.isFinite(Number(input.value))) return true;
    showSettingsStatus("Enter a number within the displayed limits.", false);
    renderSettings();
    return false;
  }

  function reportError(category) {
    if (root.WatchDashTelemetry)
      root.WatchDashTelemetry.error(category, "settings");
  }

  function extensionApis() {
    const api = root.chrome;
    if (!api || !api.storage || !api.storage.sync || !api.runtime) {
      return null;
    }

    return api;
  }
})(globalThis);
