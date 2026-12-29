const test = require("node:test");
const assert = require("node:assert/strict");
const settingsTools = require("../src/shared/settings.js");
const { createPage } = require("./fake-page.js");

test("a site switched off is left alone while others keep working", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 }, stored: { disabledSites: ["youtube.com"] } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  assert.equal(video.playbackRate, 1);
  assert.equal(page.key("+").defaultPrevented, false);
  const status = page.message({ type: "watch-dash:status" });
  assert.equal(status.siteDisabled, true);
  assert.equal(status.enabled, false);
  page.message({ type: "watch-dash:command", command: "increase-speed" });
  await page.settle();
  assert.deepEqual({ ...page.local[settingsTools.siteSpeedsKey] }, { "youtube.com": 2 });
  assert.deepEqual(page.toasts, []);

  page.changeSettings({ disabledSites: [] });
  await page.settle();
  assert.equal(video.playbackRate, 2);

  // crunchyroll's player iframe has its own host, but the popup offers the tab's
  const frame = createPage({ host: "static.crunchyroll.com", stored: { disabledSites: ["crunchyroll.com"] } });
  frame.addVideo();
  await frame.settle();
  assert.equal(frame.message({ type: "watch-dash:status" }).siteDisabled, true);
  assert.equal(createPage({ host: "notcrunchyroll.com", stored: { disabledSites: ["crunchyroll.com"] } }).message({ type: "watch-dash:status" }).siteDisabled, false);
});

test("an empty page leaves a player command for the frame with the video", async () => {
  const page = createPage({ host: "www.crunchyroll.com" });
  const command = { type: "watch-dash:command", command: "increase-speed", videoOnly: true };
  await page.settle();

  assert.equal(page.message(command), null);
  assert.equal(page.message({ type: "watch-dash:status" }).rate, 1);
  const video = page.addVideo();
  assert.equal(page.message(command).videoCount, 1);
  assert.equal(video.playbackRate, 1.1);
});

test("remembered site speed applies when a video starts", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 1.75 } });
  const video = page.addVideo();
  await page.settle();

  page.fire(video, "play");
  await page.settle();

  assert.equal(video.playbackRate, 1.75);
});

test("player resets are re-applied but the player wins after four rounds", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  for (let round = 1; round <= 4; round += 1) {
    page.playerReset(video, 1);
    await page.settle();
    assert.equal(video.playbackRate, 2, `round ${round} should be fought`);
  }

  page.playerReset(video, 1);
  await page.settle();
  assert.equal(video.playbackRate, 1);
});

test("a speed picked in the site's own menu is followed but not saved", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.context.navigator.userActivation.isActive = true;
  page.playerReset(video, 1.25);
  await page.settle();

  assert.equal(video.playbackRate, 1.25);
  assert.equal(page.message({ type: "watch-dash:status" }).rate, 1.25);
  assert.equal(page.local[settingsTools.siteSpeedsKey]["youtube.com"], 2);
});

test("a reset right after a new source loads is fought even after a click", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.context.navigator.userActivation.isActive = true;
  page.fire(video, "loadstart");
  page.playerReset(video, 1);
  await page.settle();

  assert.equal(video.playbackRate, 2);
});

test("a reset after a seek is fought even right after a key press", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  // the arrow key that caused the seek leaves the page with user activation
  page.context.navigator.userActivation.isActive = true;
  page.fire(video, "seeking");
  page.fire(video, "seeked");
  page.playerReset(video, 1);
  await page.settle();

  assert.equal(video.playbackRate, 2);
  assert.equal(page.message({ type: "watch-dash:status" }).rate, 2);
});

test("hotkeys step the speed and save it for the site", async () => {
  const page = createPage();
  const video = page.addVideo();
  await page.settle();

  const event = page.key("+");
  await page.settle();

  assert.equal(event.defaultPrevented, true);
  assert.equal(video.playbackRate, 1.1);
  assert.equal(page.local[settingsTools.siteSpeedsKey]["youtube.com"], 1.1);

  // ctrl and cmd with "=" are the browser's zoom in
  for (const modifier of ["ctrlKey", "metaKey"]) {
    assert.equal(page.key("=", undefined, { [modifier]: true }).defaultPrevented, false, modifier);
  }
  await page.settle();
  assert.equal(video.playbackRate, 1.1);
});

test("hotkeys follow custom bindings", async () => {
  const page = createPage({ stored: { increaseKey: "Alt+code:BracketRight", resetKey: "" } });
  const video = page.addVideo();
  await page.settle();

  assert.equal(page.key("+").defaultPrevented, false, "the old default is unbound");
  assert.equal(page.key("=").defaultPrevented, false, "and so is its alias");
  page.key("]", undefined, { altKey: true, code: "BracketRight" });
  await page.settle();
  assert.equal(video.playbackRate, 1.1);

  assert.equal(page.key("\\").defaultPrevented, false, "a cleared binding is off");
});

test("hotkeys are ignored while typing", async () => {
  const page = createPage();
  const video = page.addVideo();
  await page.settle();

  const event = page.key("+", { closest: () => ({}), isContentEditable: false });
  await page.settle();

  assert.equal(event.defaultPrevented, false);
  assert.equal(video.playbackRate, 1);
});

test("turning WatchDash off only undoes the speed it set", async () => {
  const page = createPage({ siteSpeeds: { "youtube.com": 2 } });
  const ours = page.addVideo();
  await page.settle();
  page.fire(ours, "play");
  await page.settle();

  // an element the site set up on its own was never written by WatchDash
  const theirs = page.addVideo({ rate: 1.5 });

  page.changeSettings({ enabled: false });
  await page.settle();

  assert.equal(ours.playbackRate, 1);
  assert.equal(theirs.playbackRate, 1.5);
});

test("youtube ads run at ad speed muted, then restore speed and sound", async () => {
  const page = createPage({ youtube: true, siteSpeeds: { "youtube.com": 1.5 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();

  page.setAd(true);
  await page.settle();
  assert.equal(video.playbackRate, 16);
  assert.equal(video.muted, true);
  assert.equal(page.message({ type: "watch-dash:status" }).adActive, true);

  // the ad's own load resets the element, which must not end the fast-forward
  page.fire(video, "loadstart");
  page.playerReset(video, 1);
  page.fire(video, "loadedmetadata");
  await page.settle();
  assert.equal(video.playbackRate, 16);

  // rounds spent fighting resets during the ad must not leave the content none
  for (let round = 0; round < 4; round += 1) {
    page.playerReset(video, 1);
    await page.settle();
  }

  page.setAd(false);
  await page.settle();
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, false);
  page.playerReset(video, 1);
  await page.settle();
  assert.equal(video.playbackRate, 1.5);
});

test("a video muted before the ad stays muted after it", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  video.muted = true;
  await page.settle();

  page.setAd(true);
  page.setAd(false);
  await page.settle();

  assert.equal(video.muted, true);
});

test("switching WatchDash off mid-ad restores normal speed", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  await page.settle();

  page.setAd(true);
  await page.settle();
  assert.equal(video.playbackRate, 16);

  page.changeSettings({ enabled: false });
  await page.settle();

  assert.equal(video.playbackRate, 1);
  assert.equal(video.muted, false);

  // an ad already showing while stored settings load is left alone too
  const early = createPage({ youtube: true, stored: { enabled: false } });
  const ad = early.addVideo();
  early.setAd(true);
  assert.equal(ad.playbackRate, 1);
  assert.equal(ad.muted, false);
});

test("youtube's ad is skipped once the skip button shows", async () => {
  const page = createPage({ youtube: true });
  const video = page.addVideo();
  video.duration = 30;
  await page.settle();

  const early = page.showAdSkipButton();
  page.fire(video, "timeupdate");
  assert.equal(early.clicks, 0, "no ad, so nothing to skip");

  page.setAd(true);
  await page.settle();
  page.fire(video, "timeupdate");
  page.fire(video, "timeupdate");

  // youtube reports untrusted clicks on its skip button to ad block detection
  assert.equal(early.clicks, 0, "the button is never clicked");
  assert.equal(video.currentTime, 30, "the ad is ended by seeking instead");
  assert.ok(page.toasts.includes("Skipped ad"));
});
