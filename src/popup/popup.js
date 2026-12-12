(function watchDashPopup() {
  const settingsTools = globalThis.WatchDashSettings;
  const siteScriptFiles = ["src/shared/settings.js", "src/content/core.js"];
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
    categories: document.getElementById("categories"),
    settingInputs: Array.from(document.querySelectorAll("[data-setting]")),
  };

  let settings = settingsTools.normalize();
  let activeTab = null;
  let status = null;

  async function init() {
    renderCategories();
    bindEvents();

    const [stored, tabs] = await Promise.all([
      chrome.storage.sync.get(settingsTools.storageKey),
      chrome.tabs.query({ active: true, currentWindow: true }),
    ]);
    settings = settingsTools.normalize(stored[settingsTools.storageKey]);
    activeTab = tabs[0] || null;

    renderSettings();
    await refreshStatus();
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
        const value = input.type === "checkbox" ? input.checked : Number(input.value);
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
    const connected = Boolean(status);
    document.body.dataset.connected = String(connected);
    elements.speedPanel.hidden = !connected;
    elements.enableSite.hidden = connected || !siteMatchPattern();

    if (!connected) {
      elements.platform.textContent = "Not active on this page";
      return;
    }

    const videos = status.videoCount === 1 ? "1 video" : `${status.videoCount} videos`;
    elements.platform.textContent = status.enabled ? `${status.platform} · ${videos}` : "Off";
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

  async function enableSite() {
    const pattern = siteMatchPattern();
    if (!pattern || !activeTab || !activeTab.id) {
      return;
    }

    elements.enableSite.disabled = true;

    try {
      if (!(await chrome.permissions.request({ origins: [pattern] }))) {
        return;
      }

      const id = `site:${pattern}`;
      await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
      await chrome.scripting.registerContentScripts([
        { id, matches: [pattern], js: siteScriptFiles, runAt: "document_idle", persistAcrossSessions: true },
      ]);
      await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: siteScriptFiles });
      await refreshStatus();
    } catch (error) {
      console.warn("WatchDash could not enable this site:", error);
    } finally {
      elements.enableSite.disabled = false;
    }
  }

  init();
})();
