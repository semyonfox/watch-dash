const test = require("node:test");
const assert = require("node:assert/strict");
const settingsTools = require("../src/shared/settings.js");
const { createWorker } = require("./fake-worker.js");

test("normalize rejects coerced values and unknown categories", () => {
  const settings = settingsTools.normalize({
    enabled: "false",
    defaultSpeed: 40,
    speedStep: "0.5",
    sponsorBlockCategories: ["intro", "malware", "sponsor"],
  });

  assert.equal(settings.enabled, true);
  assert.equal(settings.defaultSpeed, 16);
  assert.equal(settings.speedStep, settingsTools.defaults.speedStep);
  assert.deepEqual(settings.sponsorBlockCategories, ["sponsor", "intro"]);
  assert.deepEqual(settingsTools.normalize(null), settingsTools.normalize({}));
});

test("v1 settings carry over under their old names", () => {
  const settings = settingsTools.normalize({
    targetSpeed: 1.5,
    youtubeAdSpeedup: false,
    skipIntros: false,
    continuePlaying: false,
    increaseHotkey: "Alt+code:BracketRight",
    disabledOrigins: ["https://www.netflix.com", "not an origin"],
    youtubeQualityControls: true,
    qualityTargetHeight: 1080,
  });

  assert.equal(settings.defaultSpeed, 1.5);
  assert.equal(settings.adSpeedup, false);
  assert.equal(settings.skipIntro, false);
  assert.equal(settings.skipStillHere, false);
  assert.equal(settings.increaseKey, "Alt+code:BracketRight");
  assert.deepEqual(settings.disabledSites, ["netflix.com"]);
  assert.equal(settings.youtubeQuality, "1080");
  assert.equal(settingsTools.normalize({ skipIntro: true, skipIntros: false }).skipIntro, true, "v2 names win");
});

test("sites the user enabled are registered again after an update clears them", async () => {
  const worker = createWorker({ registered: ["watchdash_old"] });

  // overlapping requests must not register the same id twice
  worker.listeners.installed();
  worker.listeners.added();
  assert.equal(await worker.syncSites(), true);
  assert.deepEqual(worker.registered().map((script) => script.id), ["site:https://jellyfin.lan/*"]);
  assert.deepEqual([...worker.registered()[0].js], [...settingsTools.siteScriptFiles]);
});

test("a first registration succeeds and a failed replacement is reported", async () => {
  assert.equal(await createWorker().syncSites(), true);

  const worker = createWorker({ registered: ["site:https://jellyfin.lan/*"], failRegister: true });
  assert.equal(await worker.syncSites(), false);
});
