const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const contentScripts = ["src/shared/settings.js", "src/content/core.js", "src/content/youtube.js"];

// the content scripts only touch storage and messaging, so a small stand-in is
// enough to run them against real media elements, events and layout
const chromeStub = `
  window.chrome = {
    runtime: { id: "test", onMessage: { addListener() {} }, sendMessage: async () => ({ segments: [] }) },
    storage: {
      sync: { get: async () => ({}), set: async () => {} },
      local: { get: async () => ({ watchDashSiteSpeeds: { "youtube.com": 2.5, localhost: 2.5 } }), set: async () => {} },
      onChanged: { addListener() {} },
    },
  };
`;

// a 60 second silent clip, served with byte ranges so it can be seeked
const clip = fs.readFileSync(path.join(__dirname, "fixtures/clip.webm"));

function serveClip(route) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || "");
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Number(range[2]) : clip.length - 1;
  return route.fulfill({
    status: range ? 206 : 200,
    contentType: "video/webm",
    body: clip.subarray(start, end + 1),
    headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${clip.length}` },
  });
}

async function loadPage(browser, url, body, script, scripts = contentScripts) {
  const page = await browser.newPage();
  await page.route("**/clip.webm", serveClip);
  await page.route(url, (route) =>
    route.fulfill({ contentType: "text/html", body: `<!doctype html><body style="margin:0">${body}</body>` }),
  );
  await page.goto(url);
  await page.addScriptTag({ content: chromeStub });
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => window.ready === true, null, { timeout: 20000 });
  for (const file of scripts) {
    await page.addScriptTag({ content: read(file) });
  }
  return page;
}

// youtube's skip handler checks isTrusted and reports a scripted click to its
// ad block detection, so the skip must come from seeking the ad to its end
async function testYouTubeAdEndsWithoutClickingSkip(browser) {
  const page = await loadPage(
    browser,
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    `<div id="movie_player" style="width:640px;height:360px">
      <video style="width:640px;height:360px" muted></video>
      <button class="ytp-skip-ad-button" style="display:none">Skip</button>
    </div>`,
    `(async () => {
      const player = document.getElementById("movie_player");
      const video = player.querySelector("video");
      const skip = player.querySelector("button");
      window.log = [];
      skip.addEventListener("click", (event) => log.push(event.isTrusted ? "trusted click" : "untrusted click"));
      video.addEventListener("timeupdate", () => { if (video.currentTime >= 5) skip.style.display = ""; });
      video.addEventListener("ended", () => { log.push("ad ended"); player.classList.remove("ad-showing"); });
      video.src = "/clip.webm";
      player.classList.add("ad-showing");
      video.play();
      window.ready = true;
    })();`,
  );

  await page.waitForFunction(() => window.log.includes("ad ended"), null, { timeout: 15000 });
  assert.deepStrictEqual(await page.evaluate(() => window.log), ["ad ended"]);
  await page.close();
}

// many players put their own rate back after a seek, and the key press that
// caused the seek must not make WatchDash read that as the viewer's choice
async function testSeekResetIsFoughtAfterKeyPress(browser) {
  const page = await loadPage(
    browser,
    "http://localhost/player",
    `<video style="width:640px;height:360px" muted></video>`,
    `(async () => {
      const video = document.querySelector("video");
      document.addEventListener("keydown", (event) => { if (event.key === "ArrowRight") video.currentTime += 1; });
      video.addEventListener("seeked", () => setTimeout(() => (video.playbackRate = 1), 50));
      video.src = "/clip.webm";
      video.play();
      window.ready = true;
    })();`,
  );

  const rate = () => page.evaluate(() => document.querySelector("video").playbackRate);
  await page.waitForFunction(() => document.querySelector("video").playbackRate === 2.5);
  // past the load grace, so only the seek check stands between a reset and adoption
  await page.waitForTimeout(4200);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(600);
  assert.strictEqual(await rate(), 2.5);
  await page.close();
}

async function testNextEpisodeReusesPlayer(browser) {
  const page = await loadPage(
    browser,
    "http://localhost/player",
    '<video muted src="/clip.webm"></video><button>Next episode</button>',
    `const video = document.querySelector("video");
    document.querySelector("button").onclick = () => {
      video.src = "/next/clip.webm";
      video.play();
    };
    window.ready = true;`,
  );
  await page.waitForFunction(() => document.querySelector("video").playbackRate === 2.5);
  await page.getByRole("button", { name: "Next episode" }).click();
  await page.waitForFunction(() => {
    const video = document.querySelector("video");
    return video.currentSrc.endsWith("/next/clip.webm") && video.currentTime > 0;
  });
  assert.equal(await page.locator("video").evaluate((video) => video.playbackRate), 2.5);
  await page.close();
}

async function testNetflixIntro(browser) {
  const page = await loadPage(
    browser,
    "https://www.netflix.com/watch/1",
    '<button data-uia="player-skip-intro" aria-label="Skip Intro">Skip Intro</button>',
    'window.ready = true; window.clicks = 0; document.querySelector("button").onclick = () => window.clicks++;',
    ["src/shared/settings.js", "src/content/core.js", "src/content/skips.js"],
  );
  await page.waitForFunction(() => window.clicks > 0);
  assert.equal(await page.evaluate(() => window.clicks), 1);
  await page.close();
}

async function testHiddenPlayerHotkeys(browser) {
  const page = await loadPage(
    browser,
    "http://localhost/player",
    '<video style="visibility:hidden;width:640px;height:360px"></video>',
    "window.ready = true;",
  );
  const video = page.locator("video");
  await page.keyboard.press("=");
  assert.equal(await video.evaluate((v) => v.playbackRate), 2.5);
  await video.evaluate((v) => v.style.visibility = "visible");
  await page.keyboard.press("=");
  assert.equal(await video.evaluate((v) => v.playbackRate), 2.6);
  await page.close();
}

async function testYouTubeQuality(browser) {
  const page = await browser.newPage();
  await page.setContent('<div id="movie_player"></div>');
  await page.evaluate(() => {
    window.ranges = [];
    const player = document.getElementById("movie_player");
    player.getAvailableQualityLevels = () => ["hd1440", "hd720", "medium"];
    player.getPlaybackQuality = () => "hd1440";
    player.setPlaybackQualityRange = (...range) => window.ranges.push(range);
    document.documentElement.dataset.watchDashQuality = "1080";
  });
  await page.addScriptTag({ content: read("src/content/youtube-quality.js") });
  assert.deepEqual(await page.evaluate(() => window.ranges), [["hd720", "hd720"]]);
  await page.evaluate(() => document.documentElement.dataset.watchDashQuality = "");
  assert.deepEqual(await page.evaluate(() => window.ranges.at(-1)), ["auto", "auto"]);
  await page.close();
}

async function testExactSpeed(browser) {
  const page = await browser.newPage();
  const changes = [];
  await page.exposeFunction("saveRate", (rate) => changes.push(rate));
  await page.addInitScript(() => {
    const status = {
      ok: true, enabled: true, playerPage: true, host: "example.com", platform: "HTML5 video", videoCount: 1, rate: 1,
    };
    window.chrome = {
      storage: { sync: { get: async () => ({}) } },
      permissions: { contains: async () => true },
      scripting: { getRegisteredContentScripts: async () => [] },
      tabs: {
        query: async () => [{ id: 1, url: "https://example.com/" }],
        sendMessage: async (id, message) => {
          if (message.type === "watch-dash:set-speed") {
            await window.saveRate(message.rate);
            status.rate = message.rate;
          }
          return status;
        },
      },
    };
  });
  const popup = require("node:url").pathToFileURL(path.join(root, "src/popup/popup.html"));
  await page.goto(popup.href);
  await page.locator("#editSpeed").click();
  const rate = page.getByLabel("Exact speed", { exact: true });
  await rate.fill("1.375");
  await rate.press("Enter");
  await page.locator("#rateError").waitFor();
  await rate.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement.id), "editSpeed");
  assert.deepStrictEqual(changes, []);
  await page.keyboard.press("Enter");
  await rate.fill("1,37");
  await rate.press("Enter");
  await page.getByText("1.37", { exact: true }).waitFor();
  assert.deepStrictEqual(changes, [1.37]);

  for (const speed of ["0.25", "16"]) {
    await page.locator("#editSpeed").click();
    await rate.fill(speed);
    await rate.press("Enter");
    await page.locator("#speedValue", { hasText: Number(speed).toFixed(2) }).waitFor();
    assert.equal(await page.getByRole("slider").inputValue(), speed);
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    for (const test of [
      testYouTubeAdEndsWithoutClickingSkip,
      testSeekResetIsFoughtAfterKeyPress,
      testNextEpisodeReusesPlayer,
      testNetflixIntro,
      testHiddenPlayerHotkeys,
      testYouTubeQuality,
      testExactSpeed,
    ]) {
      await test(browser);
      console.log(`ok ${test.name}`);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
