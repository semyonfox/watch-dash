(function watchDashPopup() {
  const settingsTools = globalThis.WatchDashSettings;
  const presets = [1, 1.25, 1.5, 2, 3];
  const categoryLabels = {
    sponsor: "Sponsor",
    selfpromo: "Self-promo",
    interaction: "Interaction",
    intro: "Intro",
    outro: "Outro",
    preview: "Preview",
    filler: "Filler",
    music_offtopic: "Non-music",
  };

  const elements = {
    ...Object.fromEntries(Array.from(document.querySelectorAll("[id]"), (element) => [element.id, element])),
    bindButtons: Array.from(document.querySelectorAll("[data-hotkey]")),
    settingInputs: Array.from(document.querySelectorAll("[data-setting]")),
  };

  let settings = settingsTools.normalize();
  let activeTab = null;
  let status = null;
  let capturing = null;
  let granted = false;

  async function init() {
    renderCategories();
    renderPresets();
    bindEvents();

    const [stored, tabs] = await Promise.all([
      chrome.storage.sync.get(settingsTools.storageKey),
      chrome.tabs.query({ active: true, currentWindow: true }),
    ]);
    settings = settingsTools.normalize(stored[settingsTools.storageKey]);
    activeTab = tabs[0] || null;

    renderSettings();
    await Promise.all([refreshStatus(), renderSiteAccess()]);
    renderStatus();
    document.querySelector("main").inert = false;
    setInterval(followPlayback, 1000);
  }

  function renderPresets() {
    for (const rate of presets) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${rate}×`;
      button.dataset.rate = String(rate);
      button.addEventListener("click", () => setSpeed(rate));
      elements.presets.append(button);
    }
  }

  function renderCategories() {
    for (const category of settingsTools.sponsorBlockCategories) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = category;
      label.append(input, categoryLabels[category]);
      elements.categories.append(label);
    }
  }

  function bindEvents() {
    for (const input of elements.settingInputs) {
      input.addEventListener("change", () => {
        // Number("") is 0, which would save the field's minimum instead of nothing
        if (input.type === "number" && !Number.isFinite(input.valueAsNumber)) {
          renderSettings();
          return;
        }
        const value =
          input.type === "checkbox" ? input.checked : input.type === "number" ? input.valueAsNumber : input.value;
        updateSettings({ [input.dataset.setting]: value });
      });
    }

    elements.categories.addEventListener("change", () => {
      const checked = Array.from(elements.categories.querySelectorAll("input:checked"), (input) => input.value);
      updateSettings({ sponsorBlockCategories: checked });
    });

    elements.editSpeed.addEventListener("click", () => {
      elements.exactRate.value = String(status.rate);
      elements.readout.hidden = true;
      elements.exactForm.hidden = false;
      elements.exactRate.focus();
      elements.exactRate.select();
    });
    elements.cancelRate.addEventListener("click", closeEditor);
    elements.exactForm.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeEditor();
      }
    });
    elements.exactForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const value = elements.exactRate.value.trim().replace(",", ".");
      const rate = Number(value);
      if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) || settingsTools.clampSpeed(rate) !== rate) {
        elements.rateError.textContent = "Enter a speed in range, for example 1.37.";
        elements.exactRate.setAttribute("aria-invalid", "true");
        elements.exactRate.focus();
        return;
      }
      await setSpeed(rate);
    });

    elements.decrease.addEventListener("click", () => sendCommand("decrease-speed"));
    elements.increase.addEventListener("click", () => sendCommand("increase-speed"));

    // preview while dragging, commit on release so the page only gets one write
    elements.scrub.addEventListener("input", () => {
      renderRate(Number(elements.scrub.value));
    });
    elements.scrub.addEventListener("change", () => setSpeed(Number(elements.scrub.value)));

    elements.enableSite.addEventListener("click", enableSite);
    elements.removeSite.addEventListener("click", removeSite);

    elements.advanced.addEventListener("toggle", () => {
      window.scrollTo(0, 0);
      if (!elements.advanced.open && elements.advanced.getBoundingClientRect().bottom > innerHeight) {
        const speed = elements.exactForm.hidden ? elements.editSpeed : elements.exactRate;
        const power = document.querySelector('[data-setting="enabled"]');
        const target = elements.speedPanel.hidden || elements.speedControls.disabled ? power : speed;
        target.focus();
      }
    });

    elements.enableHere.addEventListener("change", () => {
      const site = activeSite();
      if (!site) {
        return;
      }
      // the entry keeping a subdomain off can be its parent's, so clear that too
      const others = settings.disabledSites.filter((entry) => !settingsTools.siteCovers(entry, site));
      updateSettings({ disabledSites: elements.enableHere.checked ? others : [...others, site] });
    });

    for (const button of elements.bindButtons) {
      button.addEventListener("click", () => {
        capturing = capturing === button.dataset.hotkey ? null : button.dataset.hotkey;
        renderSettings();
      });
      // moving to another field cancels, or its typing would become the binding
      button.addEventListener("blur", () => {
        if (capturing === button.dataset.hotkey) {
          capturing = null;
          renderSettings();
        }
      });
    }

    // capture phase so the bind button's own keyboard activation never fires
    document.addEventListener(
      "keydown",
      (event) => {
        if (!capturing || ["Shift", "Alt", "Control", "Meta", "AltGraph", "Tab"].includes(event.key)) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        const setting = capturing;
        capturing = null;

        if (event.key === "Escape") {
          renderSettings();
        } else if (event.key === "Backspace" || event.key === "Delete") {
          updateSettings({ [setting]: "" });
        } else if (!event.ctrlKey && !event.metaKey) {
          updateSettings({ [setting]: settingsTools.hotkeyFromEvent(event) });
        } else {
          renderSettings();
        }
      },
      true,
    );
  }

  function closeEditor() {
    const restoreFocus = elements.exactForm.contains(document.activeElement);
    elements.exactForm.hidden = true;
    elements.readout.hidden = false;
    elements.exactRate.removeAttribute("aria-invalid");
    elements.rateError.textContent = "";
    if (restoreFocus) elements.editSpeed.focus();
  }

  async function updateSettings(partial) {
    const previous = settings;
    const next = settingsTools.normalize({ ...settings, ...partial });
    settings = next;
    showSiteError("");
    renderSettings();
    try {
      await chrome.storage.sync.set({ [settingsTools.storageKey]: next });
    } catch {
      if (settings === next) {
        settings = previous;
        renderSettings();
        showSiteError("Couldn’t save your change. Try again.");
      }
    }
    await refreshStatus();
  }

  function renderSettings() {
    elements.powerLabel.textContent = settings.enabled ? "On" : "Off";
    for (const input of elements.settingInputs) {
      const value = settings[input.dataset.setting];
      if (input.type === "checkbox") {
        input.checked = value;
      } else {
        input.value = String(value);
      }
    }

    for (const input of elements.categories.querySelectorAll("input")) {
      input.checked = settings.sponsorBlockCategories.includes(input.value);
    }

    elements.categories.disabled = !settings.sponsorBlock;

    for (const button of elements.bindButtons) {
      const listening = capturing === button.dataset.hotkey;
      button.textContent = listening ? "Press a key" : settingsTools.describeHotkey(settings[button.dataset.hotkey]);
      button.setAttribute("aria-pressed", String(listening));
      button.setAttribute("aria-label", `${button.previousElementSibling.textContent}, ${button.textContent}`);
    }
  }

  async function sendToTab(message) {
    if (!activeTab || !activeTab.id) {
      return null;
    }

    const site = activeSite();
    if (site && settingsTools.siteCovers("crunchyroll.com", site)) {
      const player = await chrome.tabs.sendMessage(activeTab.id, { ...message, videoOnly: true }).catch(() => null);
      if (player?.ok) return { ...player, host: site };
    }

    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, message);
      return response && response.ok ? response : null;
    } catch {
      // no content script in this tab
      return null;
    }
  }

  async function refreshStatus() {
    status = await sendToTab({ type: "watch-dash:status" });
    renderStatus();
  }

  function setSpeed(rate) {
    return changeSpeed({ type: "watch-dash:set-speed", rate });
  }

  function sendCommand(command) {
    return changeSpeed({ type: "watch-dash:command", command });
  }

  async function changeSpeed(message) {
    closeEditor();
    status = await sendToTab(message);
    showSiteError(status ? "" : "The tab didn’t respond. Reload the page and try again.");
    renderStatus();
  }

  function renderStatus() {
    const connected = Boolean(status?.playerPage);
    elements.speedPanel.hidden = !connected;
    elements.welcome.hidden = connected;

    if (!connected) {
      elements.enableSite.hidden = Boolean(status) || !siteMatchPattern() || !settings.enabled;
      if (!settings.enabled) {
        elements.welcomeTitle.textContent = "WatchDash is off";
        elements.welcomeHint.textContent = "Turn it on above to control playback.";
      } else if (status) {
        elements.welcomeTitle.textContent = "Open a Prime Video title";
        elements.welcomeHint.textContent = "WatchDash leaves Amazon shopping pages alone.";
      } else if (!elements.enableSite.hidden) {
        elements.welcomeTitle.textContent = activeSite();
        elements.welcomeHint.textContent = granted
          ? "Reload the page to connect to the player."
          : "Allow access to change playback speed on this site.";
      } else {
        elements.welcomeTitle.textContent = "WatchDash can’t run on this page";
        elements.welcomeHint.textContent = "Open a video on a supported site, then choose a speed here.";
      }
      return;
    }

    const enabled = settings.enabled && status.enabled && !status.siteDisabled;
    const ad = enabled && status.adActive;
    elements.platform.textContent =
      status.videoCount > 1 ? `${status.platform} · ${status.videoCount} videos` : status.platform;
    elements.host.textContent = status.host;
    elements.enableHere.checked = !status.siteDisabled;
    elements.speedControls.disabled = !enabled;
    elements.scope.textContent = settings.rememberSiteSpeed ? "Speed remembered on this site" : "Speed for this tab only";
    if (!enabled) closeEditor();

    let activity = status.playbackState || "Waiting";
    let notice = "";
    if (!enabled) {
      activity = "Off";
      notice = !settings.enabled
        ? "Turn WatchDash on to use this speed."
        : status.siteDisabled ? "Use the site switch below to resume." : "Reopen the popup to reconnect.";
    } else if (!status.videoCount) {
      activity = "Waiting";
      notice = "No video found on this page";
      elements.scope.textContent = "Choose a speed for the next video.";
    } else if (ad) {
      activity = status.playbackRate ? `Ad at ${status.playbackRate}×` : "Ad";
      notice = `${status.muted ? "Ad muted. " : ""}Set the speed for after the ad.`;
    } else if (status.playbackRate && Math.abs(status.playbackRate - status.rate) > 0.001) {
      notice = `The player is using ${status.playbackRate}× instead of your chosen speed.`;
    } else if (!status.resolution) {
      notice = "Waiting for the video to load.";
    }
    elements.activity.dataset.state = ad ? "ad" : activity.toLowerCase();
    if (elements.activity.textContent !== activity) elements.activity.textContent = activity;
    elements.notice.textContent = notice;
    elements.notice.hidden = !notice;
    renderDiagnostics(enabled);

    for (const button of elements.presets.children) {
      button.setAttribute("aria-pressed", String(Math.abs(Number(button.dataset.rate) - status.rate) < 0.001));
    }
    elements.editSpeed.setAttribute("aria-label", `Enter exact speed, currently ${status.rate} times`);
    renderScale(status.rate);
    renderRate(status.rate);
  }

  function renderDiagnostics(enabled) {
    elements.diagnostics.hidden = !status.resolution;
    if (!status.resolution) return;

    elements.resolution.textContent = status.resolution.replace("x", "×");
    const count = status.droppedFrames;
    elements.frames.hidden = typeof count !== "number";
    elements.dropped.textContent = `${count} ${count === 1 ? "frame" : "frames"}`;
    const youtube = status.platform === "YouTube";
    elements.modeLabel.textContent = youtube ? "Ad speed" : "Speed step";
    elements.mode.textContent = youtube
      ? enabled && settings.adSpeedup ? `${settings.adSpeed}×${settings.adMute ? " muted" : ""}` : "Off"
      : `${settings.speedStep}×`;
  }

  function renderScale(rate) {
    const [min, max] = rate < 0.5 ? [0.25, 1.5] : rate > 3 ? [1, 16] : [0.5, 3];
    elements.scrub.min = String(min);
    elements.scrub.max = String(max);
    elements.scrub.value = String(rate);
    for (const [index, label] of Array.from(elements.scale.children).entries()) {
      label.textContent = String(min + index * (max - min) / 5);
    }
  }

  function renderRate(rate) {
    elements.speedValue.toggleAttribute("data-wide", rate >= 10);
    const text = rate.toFixed(2);
    if (elements.speedValue.textContent !== text) elements.speedValue.textContent = text;
    elements.scrub.setAttribute("aria-valuetext", `${rate} times`);
  }

  async function followPlayback() {
    if (document.hidden || !status?.playerPage || elements.advanced.open || !elements.exactForm.hidden) {
      return;
    }
    const previous = status;
    const next = await sendToTab({ type: "watch-dash:status" });
    if (!next || previous !== status || elements.scrub.matches(":active")) return;
    if (Object.keys(next).some((key) => next[key] !== previous[key])) {
      status = next;
      renderStatus();
    }
  }

  function activeSite() {
    try {
      return settingsTools.siteKey(new URL(activeTab.url).hostname);
    } catch {
      return null;
    }
  }

  function siteMatchPattern() {
    try {
      const url = new URL(activeTab && activeTab.url);
      return url.protocol === "http:" || url.protocol === "https:"
        ? `${url.protocol}//${url.hostname}/*`
        : null;
    } catch {
      return null;
    }
  }

  async function syncSites() {
    const response = await chrome.runtime.sendMessage({ type: "watch-dash:sync-sites" });
    return Boolean(response && response.ok);
  }

  function showSiteError(text) {
    elements.siteError.textContent = text;
    elements.siteError.hidden = !text;
    if (text) elements.siteError.scrollIntoView({ block: "nearest" });
  }

  async function enableSite() {
    const pattern = siteMatchPattern();
    if (!pattern || !activeTab || !activeTab.id) {
      return;
    }

    showSiteError("");
    elements.enableSite.disabled = true;

    try {
      // access is already there when the tab was open before an install or
      // update, after firefox closed the popup for the prompt, or when an
      // earlier registration failed, which only another sync can repair
      if (granted) {
        const synced = await syncSites();
        await chrome.tabs.reload(activeTab.id);
        if (synced) {
          window.close();
        } else {
          showSiteError("WatchDash couldn't register your enabled sites. Try again.");
        }
        return;
      }

      if (!(await chrome.permissions.request({ origins: [pattern] }))) {
        showSiteError("Access wasn’t granted. Choose Enable on this site to try again.");
        return;
      }

      const synced = await syncSites();
      await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: [...settingsTools.siteScriptFiles] });
      await Promise.all([refreshStatus(), renderSiteAccess()]);
      renderStatus();
      if (!synced) {
        showSiteError("WatchDash is on in this tab, but couldn't stay enabled here. Reload the page and try again.");
      }
    } catch (error) {
      console.warn("WatchDash could not enable this site:", error);
      showSiteError("WatchDash couldn't be enabled on this site.");
    } finally {
      elements.enableSite.disabled = false;
    }
  }

  // only sites granted through "Enable on this site" can be removed here. the
  // built-in streaming sites are manifest permissions the browser manages
  async function renderSiteAccess() {
    const pattern = siteMatchPattern();
    const [registered] = pattern
      ? await chrome.scripting.getRegisteredContentScripts({ ids: [`site:${pattern}`] }).catch(() => [])
      : [];
    granted = Boolean(pattern) && (await chrome.permissions.contains({ origins: [pattern] }).catch(() => false));
    elements.removeSite.hidden = !registered;
    elements.enableSite.textContent = granted ? "Reload to enable" : "Enable on this site";
  }

  async function removeSite() {
    const pattern = siteMatchPattern();
    if (!pattern) {
      return;
    }

    showSiteError("");
    elements.removeSite.disabled = true;
    try {
      await chrome.permissions.remove({ origins: [pattern] });
      if (!(await syncSites())) {
        throw new Error("the site registration was not updated");
      }
      // scripts already in the tab keep running until it reloads
      await chrome.tabs.reload(activeTab.id);
      window.close();
    } catch (error) {
      console.warn("WatchDash could not remove this site:", error);
      showSiteError("WatchDash couldn't finish removing this site. Try again.");
      elements.removeSite.disabled = false;
    }
  }

  init().catch(() => {
    const main = document.querySelector("main");
    main.replaceChildren(elements.welcome);
    main.inert = false;
    elements.welcome.hidden = false;
    elements.welcomeTitle.textContent = "Couldn’t load WatchDash";
    elements.welcomeHint.textContent = "Close the popup and open it again.";
    elements.enableSite.hidden = true;
  });
})();
