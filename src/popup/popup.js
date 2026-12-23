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
    platform: document.getElementById("platform"),
    speedPanel: document.getElementById("speedPanel"),
    host: document.getElementById("host"),
    speedValue: document.getElementById("speedValue"),
    adBadge: document.getElementById("adBadge"),
    decrease: document.getElementById("decrease"),
    increase: document.getElementById("increase"),
    scrub: document.getElementById("scrub"),
    enableSite: document.getElementById("enableSite"),
    removeSite: document.getElementById("removeSite"),
    siteError: document.getElementById("siteError"),
    disableSite: document.getElementById("disableSite"),
    presets: document.getElementById("presets"),
    keyHints: document.getElementById("keyHints"),
    diagnostics: document.getElementById("diagnostics"),
    bindButtons: Array.from(document.querySelectorAll("[data-hotkey]")),
    categories: document.getElementById("categories"),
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
  }

  function renderPresets() {
    for (const rate of presets) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${rate}x`;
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

    elements.decrease.addEventListener("click", () => sendCommand("decrease-speed"));
    elements.increase.addEventListener("click", () => sendCommand("increase-speed"));

    // preview while dragging, commit on release so the page only gets one write
    elements.scrub.addEventListener("input", () => {
      renderRate(Number(elements.scrub.value));
    });
    elements.scrub.addEventListener("change", () => setSpeed(Number(elements.scrub.value)));

    elements.enableSite.addEventListener("click", enableSite);
    elements.removeSite.addEventListener("click", removeSite);

    elements.disableSite.addEventListener("change", () => {
      const site = activeSite();
      if (!site) {
        return;
      }
      // the entry keeping a subdomain off can be its parent's, so clear that too
      const others = settings.disabledSites.filter((entry) => !settingsTools.siteCovers(entry, site));
      updateSettings({ disabledSites: elements.disableSite.checked ? [...others, site] : others });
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

  async function updateSettings(partial) {
    settings = settingsTools.normalize({ ...settings, ...partial });
    renderSettings();
    await chrome.storage.sync.set({ [settingsTools.storageKey]: settings });
    await refreshStatus();
  }

  function renderSettings() {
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
    }

    const hints = ["increaseKey", "decreaseKey", "resetKey"].map((key) => settingsTools.describeHotkey(settings[key]));
    elements.keyHints.replaceChildren(
      ...hints.map((hint) => Object.assign(document.createElement("kbd"), { textContent: hint })),
    );
    elements.keyHints.hidden = !settings.hotkeys;
    elements.keyHints.setAttribute("aria-label", `Hotkeys: ${hints[0]} faster, ${hints[1]} slower, ${hints[2]} reset`);
    elements.adBadge.textContent = `Ad \u25b8\u25b8 ${settings.adSpeed}x`;
  }

  async function sendToTab(message) {
    if (!activeTab || !activeTab.id) {
      return null;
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

  async function setSpeed(rate) {
    status = (await sendToTab({ type: "watch-dash:set-speed", rate })) || status;
    renderStatus();
  }

  async function sendCommand(command) {
    status = (await sendToTab({ type: "watch-dash:command", command })) || status;
    renderStatus();
  }

  function renderStatus() {
    const connected = Boolean(status && status.playerPage);
    document.body.dataset.connected = String(connected);
    elements.speedPanel.hidden = !connected;
    elements.enableSite.hidden = Boolean(status) || !siteMatchPattern();

    if (!connected) {
      elements.platform.textContent = "Not active on this page";
      return;
    }

    const videos = status.videoCount === 1 ? "1 video" : `${status.videoCount} videos`;
    elements.platform.textContent = status.siteDisabled
      ? "Off on this site"
      : status.enabled
        ? `${status.platform} · ${videos}`
        : "Off";
    elements.disableSite.checked = Boolean(status.siteDisabled);

    const dropped = typeof status.droppedFrames === "number" ? ` · ${status.droppedFrames} dropped frames` : "";
    elements.diagnostics.textContent = status.resolution ? `Decoding ${status.resolution}${dropped}` : "";
    elements.diagnostics.hidden = !status.resolution;

    for (const button of elements.presets.children) {
      button.setAttribute("aria-pressed", String(Math.abs(Number(button.dataset.rate) - status.rate) < 0.001));
    }
    elements.host.textContent = status.host;
    elements.adBadge.hidden = !status.adActive;
    elements.scrub.value = String(status.rate);
    renderRate(status.rate);
  }

  function renderRate(rate) {
    const min = Number(elements.scrub.min);
    const max = Number(elements.scrub.max);
    const fill = ((Math.min(max, Math.max(min, rate)) - min) / (max - min)) * 100;
    elements.speedValue.textContent = rate.toFixed(2);
    elements.scrub.parentElement.style.setProperty("--fill", `${fill}%`);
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
        return;
      }

      const synced = await syncSites();
      await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: [...settingsTools.siteScriptFiles] });
      await Promise.all([refreshStatus(), renderSiteAccess()]);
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

  init();
})();
