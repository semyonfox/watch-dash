const test = require("node:test");
const assert = require("node:assert/strict");
const sponsorBlock = require("../src/background/sponsorblock.js");
const { createPage } = require("./fake-page.js");

test("sponsorblock segments are skipped once while playing", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    segments: [{ start: 10, end: 40, category: "sponsor", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  video.paused = true;
  video.currentTime = 12;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 12, "paused playback is never moved");

  video.paused = false;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 40);
  assert.deepEqual(page.toasts.slice(-1), ["Skipped sponsor"]);

  // seeking back into the segment means the viewer wants to watch it
  video.currentTime = 20;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 20);
});

test("sponsorblock skips on time at high speed instead of on the next timeupdate", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    siteSpeeds: { "youtube.com": 16 },
    segments: [{ start: 10, end: 13, category: "interaction", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  // at 16x the next timeupdate would land 4 seconds later, past this segment
  video.currentTime = 8;
  page.fire(video, "timeupdate");
  assert.equal(video.currentTime, 8);

  // the timer set on that timeupdate fires once playback reaches the segment
  video.currentTime = 10.05;
  page.runTimers();
  assert.equal(video.currentTime, 13);
});

test("sponsorblock never seeks during an ad", async () => {
  const page = createPage({
    youtube: true,
    stored: { sponsorBlock: true },
    segments: [{ start: 0, end: 30, category: "intro", uuid: "a" }],
  });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "loadedmetadata");
  await page.settle();

  page.setAd(true);
  video.currentTime = 2;
  page.fire(video, "timeupdate");

  assert.equal(video.currentTime, 2);
});

test("sponsorblock lookups send only a hash prefix and keep valid skip segments", async () => {
  const videoId = "dQw4w9WgXcQ";
  const requested = [];
  const fakeFetch = async (url) => {
    requested.push(url);
    return {
      status: 200,
      ok: true,
      json: async () => [
        { videoID: "otherVideo1", segments: [{ segment: [0, 5], category: "sponsor", UUID: "x", actionType: "skip" }] },
        {
          videoID: videoId,
          segments: [
            { segment: [5, 20], category: "sponsor", UUID: "keep", actionType: "skip" },
            { segment: [30, 25], category: "intro", UUID: "backwards", actionType: "skip" },
            { segment: [40, 50], category: "sponsor", UUID: "mute", actionType: "mute" },
          ],
        },
      ],
    };
  };

  const segments = await sponsorBlock.fetchSegments(videoId, ["sponsor", "intro"], fakeFetch);

  assert.deepEqual(segments, [{ start: 5, end: 20, category: "sponsor", uuid: "keep" }]);
  assert.match(requested[0], /\/skipSegments\/[0-9a-f]{4}\?/);
  assert.ok(!requested[0].includes(videoId));
});

test("sponsorblock treats 404 as no segments", async () => {
  const segments = await sponsorBlock.fetchSegments("aaaaaaaaaaa", ["sponsor"], async () => ({
    status: 404,
    ok: false,
  }));

  assert.deepEqual(segments, []);
});

test("netflix skip buttons are clicked once and only when their setting is on", async () => {
  const page = createPage({ host: "www.netflix.com", skips: true, stored: { skipRecap: false } });
  page.addVideo();
  const intro = page.addElement("[data-uia='player-skip-intro']");
  const recap = page.addElement("[data-uia='player-skip-recap'], [data-uia='player-skip-preplay']");

  await page.check();
  await page.check();

  assert.equal(intro.clicks, 1, "the cooldown stops a second click on the same button");
  assert.equal(recap.clicks, 0);
  assert.ok(page.toasts.includes("Skipped intro"));
  assert.equal(page.message({ type: "watch-dash:status" }).platform, "Netflix");
});

test("amazon counts as Prime Video only on its video pages", async () => {
  for (const [url, clicks] of [
    ["https://www.amazon.co.uk/gp/video/detail/B1", 1],
    ["https://www.amazon.de/-/en/gp/video/detail/B1", 1],
    ["https://www.amazon.com/dp/B1", 0],
    ["https://www.amazon.com.evil.test/gp/video/detail/B1", 0],
  ]) {
    const page = createPage({ host: new URL(url).hostname, url, skips: true });
    const skip = page.addElement(".atvwebplayersdk-skipelement-button");
    await page.check();
    assert.equal(skip.clicks, clicks, url);
  }
});

test("speed on amazon follows the page into and out of its video pages", async () => {
  const url = "https://www.amazon.com/dp/B1";
  const page = createPage({ host: "www.amazon.com", url, skips: true, siteSpeeds: { "amazon.com": 2 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.check();
  assert.equal(video.playbackRate, 1, "a product video is left alone");
  assert.equal(page.key("+").defaultPrevented, false);
  assert.equal(page.message({ type: "watch-dash:status" }).playerPage, false);

  page.context.location.pathname = "/gp/video/detail/B1";
  await page.check();
  assert.equal(video.playbackRate, 2);

  page.context.location.pathname = "/dp/B1";
  await page.check();
  assert.equal(video.playbackRate, 1);
});

test("a shared skip button is matched by its text", async () => {
  const page = createPage({ host: "play.max.com", skips: true, stored: { skipRecap: false } });
  page.addVideo();
  const button = page.addElement("[data-testid='player-ux-skip-button']", { text: "Skip Recap" });

  await page.check();
  assert.equal(button.clicks, 0, "recap skipping is off, and this is not an intro");

  button.textContent = "Skip Intro";
  await page.check();
  assert.equal(button.clicks, 1);
});

test("shadow root selectors reach buttons inside web components", async () => {
  const page = createPage({ host: "www.disneyplus.com", skips: true });
  page.addVideo();
  const inner = { clicks: 0, click() { this.clicks += 1; }, checkVisibility: () => true, closest: () => null, getAttribute: () => null, textContent: "" };
  const skipButton = { shadowRoot: { querySelectorAll: (selector) => (selector === "button" ? [inner] : []) } };
  page.addElement("skip-overlay", {
    shadowRoot: { querySelectorAll: (selector) => (selector === "skip-button" ? [skipButton] : []) },
  });

  await page.check();

  assert.equal(inner.clicks, 1);
});

test("streaming ads run at the site's capped speed, muted, then restore", async () => {
  const page = createPage({ host: "www.hulu.com", skips: true, siteSpeeds: { "hulu.com": 1.5 } });
  const video = page.addVideo();
  await page.settle();
  page.fire(video, "play");
  await page.settle();
  assert.equal(video.playbackRate, 1.5);

  page.addElement(".AdUnitView__adBar");
  await page.check();
  assert.equal(video.playbackRate, 8, "hulu is capped below the 16x default");
  assert.equal(video.muted, true);

  // an ad player that starts its own element mid-ad gets the same treatment
  const adVideo = page.addVideo();
  page.fire(adVideo, "play");
  await page.settle();
  assert.equal(adVideo.playbackRate, 8);
  assert.equal(adVideo.muted, true);

  page.removeElements(".AdUnitView__adBar");
  await page.check();
  assert.equal(video.playbackRate, 1.5);
  assert.equal(video.muted, false);
  assert.equal(adVideo.muted, false);
});

test("jellyfin is found by its own markup on any address", async () => {
  const meta = "meta[name='application-name'][content*='Jellyfin' i]";
  const page = createPage({ host: "localhost", skips: true, markup: { [meta]: [{}] } });
  page.addVideo();
  const intro = page.addElement(".btnSkipIntro, button[title*='Skip Intro' i]");

  await page.check();

  assert.equal(intro.clicks, 1);
  assert.equal(page.message({ type: "watch-dash:status" }).platform, "Jellyfin");
  assert.equal(createPage({ host: "localhost", skips: true }).message({ type: "watch-dash:status" }).platform, "HTML5 video");
});

test("hidden ad markers are ignored", async () => {
  const page = createPage({ host: "www.hulu.com", skips: true });
  const video = page.addVideo();
  page.addElement(".AdUnitView__adBar").shown = false;

  await page.check();

  assert.equal(video.playbackRate, 1);
  assert.equal(page.message({ type: "watch-dash:status" }).adActive, false);
});

test("the intro and recap switches apply independently to labelled skip buttons", async () => {
  for (const [host, selector, text, setting] of [
    ["www.primevideo.com", ".atvwebplayersdk-skipelement-button", "Skip Intro", "skipIntro"],
    ["www.primevideo.com", ".atvwebplayersdk-skipelement-button", "Skip Recap", "skipRecap"],
    ["www.paramountplus.com", "[aria-label='Skip Intro']:not(.disabled)", "Skip Intro", "skipIntro"],
  ]) {
    const page = createPage({ host, skips: true, stored: { [setting]: false } });
    const button = page.addElement(selector, { text });
    await page.check();
    assert.equal(button.clicks, 0, `${host} with ${setting} off`);

    page.changeSettings({ [setting]: true });
    await page.check();
    assert.equal(button.clicks, 1, `${host} with ${setting} on`);
  }
});
