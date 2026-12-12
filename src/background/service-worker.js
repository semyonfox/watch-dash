// chrome runs this as a service worker; firefox has no worker support for
// extensions and loads the same files as background.scripts instead
if (typeof importScripts === "function") {
  importScripts("../shared/settings.js", "sponsorblock.js");
}

const settingsTools = globalThis.WatchDashSettings;
const sponsorBlock = globalThis.WatchDashSponsorBlock;

chrome.runtime.onInstalled.addListener(() => {
  migrateSettings().catch((error) => console.warn("WatchDash could not migrate settings:", error));
  reregisterSites().catch((error) => console.warn("WatchDash could not update enabled sites:", error));
});

// v1 kept settings under other names and per-origin speeds inside them, so an
// update rewrites both into what v2 reads
async function migrateSettings() {
  const key = settingsTools.storageKey;
  const stored = (await chrome.storage.sync.get(key))[key];
  if (!stored || typeof stored !== "object") {
    return;
  }

  const next = settingsTools.normalize(stored);
  if (JSON.stringify(next) !== JSON.stringify(stored)) {
    await chrome.storage.sync.set({ [key]: next });
  }

  if (stored.originSpeeds && typeof stored.originSpeeds === "object") {
    const speedsKey = settingsTools.siteSpeedsKey;
    const local = (await chrome.storage.local.get(speedsKey))[speedsKey] || {};
    const carried = {};
    for (const [origin, speed] of Object.entries(stored.originSpeeds)) {
      try {
        carried[settingsTools.siteKey(new URL(origin).hostname)] = settingsTools.clampSpeed(speed);
      } catch {
        // not an origin, nothing to carry
      }
    }
    await chrome.storage.local.set({ [speedsKey]: { ...carried, ...local } });
  }
}

// registrations name their files, so sites enabled under an older bundle
// (including v1's watchdash_ ids) are registered again with the current one
async function reregisterSites() {
  const scripts = await chrome.scripting.getRegisteredContentScripts();
  const sites = scripts.filter((script) => script.id.startsWith("site:") || script.id.startsWith("watchdash_"));

  const done = new Set();
  for (const script of sites) {
    await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
    const pattern = script.matches[0];
    if (done.has(pattern)) {
      continue;
    }
    done.add(pattern);
    await chrome.scripting.registerContentScripts([
      {
        id: `site:${pattern}`,
        matches: [pattern],
        js: [...settingsTools.siteScriptFiles],
        runAt: "document_idle",
        persistAcrossSessions: true,
      },
    ]);
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    return;
  }

  // most tabs have no content script, so a missing receiver is expected
  chrome.tabs.sendMessage(tab.id, { type: "watch-dash:command", command }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || message.type !== "watch-dash:sponsorblock") {
    return false;
  }

  // categories come from a content script, so only known ones reach the request
  const categories = Array.isArray(message.categories)
    ? settingsTools.sponsorBlockCategories.filter((category) => message.categories.includes(category))
    : [];

  sponsorBlock
    .fetchSegments(String(message.videoId), categories)
    .then((segments) => sendResponse({ segments }))
    .catch(() => sendResponse({ segments: [] }));

  return true;
});
