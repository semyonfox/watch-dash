// chrome runs this as a service worker; firefox has no worker support for
// extensions and loads the same files as background.scripts instead
if (typeof importScripts === "function") {
  importScripts("../shared/settings.js", "sponsorblock.js");
}

const settingsTools = globalThis.WatchDashSettings;
const sponsorBlock = globalThis.WatchDashSponsorBlock;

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
