// chrome runs this as a service worker; firefox has no worker support for
// extensions and loads the same files as background.scripts instead
if (typeof importScripts === "function") {
  importScripts("../shared/settings.js", "sponsorblock.js");
}

const settingsTools = globalThis.WatchDashSettings;
const sponsorBlock = globalThis.WatchDashSponsorBlock;

chrome.runtime.onInstalled.addListener(() => {
  migrateSettings().catch((error) => console.warn("WatchDash could not migrate settings:", error));
  queueSiteSync();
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

// updates clear every dynamic registration but keep granted origins, so the
// sites the user enabled are rebuilt from the optional origins they granted
async function syncSites() {
  const builtIn = new Set(chrome.runtime.getManifest().host_permissions);
  const { origins = [] } = await chrome.permissions.getAll();
  const patterns = origins.filter((origin) => !builtIn.has(origin));
  const stale = (await chrome.scripting.getRegisteredContentScripts())
    .map((script) => script.id)
    .filter((id) => id.startsWith("site:") || id.startsWith("watchdash_"));

  if (stale.length) {
    await chrome.scripting.unregisterContentScripts({ ids: stale });
  }
  if (patterns.length) {
    await chrome.scripting.registerContentScripts(
      patterns.map((pattern) => ({
        id: `site:${pattern}`,
        matches: [pattern],
        js: [...settingsTools.siteScriptFiles],
        runAt: "document_idle",
        persistAcrossSessions: true,
      })),
    );
  }
}

// install, permission events and the popup can all ask at once, and two
// overlapping runs would register the same id twice
let siteSync = Promise.resolve();
function queueSiteSync() {
  siteSync = siteSync.then(syncSites).then(
    () => true,
    (error) => {
      console.warn("WatchDash could not update enabled sites:", error);
      return false;
    },
  );
  return siteSync;
}

// firefox closes the popup for the permission prompt, so registering here is
// what makes the first grant work there
chrome.permissions.onAdded.addListener(queueSiteSync);
chrome.permissions.onRemoved.addListener(queueSiteSync);

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    return;
  }

  // most tabs have no content script, so a missing receiver is expected
  chrome.tabs.sendMessage(tab.id, { type: "watch-dash:command", command }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message) {
    return false;
  }

  if (message.type === "watch-dash:sync-sites") {
    queueSiteSync().then((ok) => sendResponse({ ok }));
    return true;
  }

  if (message.type !== "watch-dash:sponsorblock") {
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
