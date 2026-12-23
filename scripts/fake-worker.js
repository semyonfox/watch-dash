const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const settingsTools = require("../src/shared/settings.js");

// like chrome, unregistering an id that isn't there is an error
function createWorker({ registered = [], failRegister = false } = {}) {
  const listeners = {};
  const on = (name) => ({ addListener: (listener) => (listeners[name] = listener) });
  let current = registered.map((id) => ({ id }));
  const has = (id) => current.some((script) => script.id === id);
  const chrome = {
    runtime: {
      id: "w",
      getManifest: () => ({ host_permissions: ["*://*.youtube.com/*"] }),
      onInstalled: on("installed"),
      onMessage: on("message"),
    },
    permissions: {
      getAll: async () => ({ origins: ["*://*.youtube.com/*", "https://jellyfin.lan/*"] }),
      onAdded: on("added"),
      onRemoved: on("removed"),
    },
    scripting: {
      getRegisteredContentScripts: async () => current,
      unregisterContentScripts: async (filter) => {
        if (!filter.ids.every(has)) {
          throw new Error("Nonexistent script ID");
        }
        current = current.filter((script) => !filter.ids.includes(script.id));
      },
      registerContentScripts: async (added) => {
        if (failRegister || added.some((script) => has(script.id))) {
          throw new Error("could not register");
        }
        current.push(...added);
      },
    },
    storage: { sync: { get: async () => ({}) } },
    commands: { onCommand: on("command") },
  };
  const source = fs.readFileSync(path.join(root, "src/background/service-worker.js"), "utf8");
  vm.runInNewContext(source, { chrome, console: { warn() {} }, WatchDashSettings: settingsTools, WatchDashSponsorBlock: {} });

  return {
    listeners,
    registered: () => current,
    syncSites: () =>
      new Promise((resolve) => {
        listeners.message({ type: "watch-dash:sync-sites" }, { id: "w" }, (reply) => resolve(reply.ok));
      }),
  };
}

module.exports = { createWorker };
