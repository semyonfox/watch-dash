const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const root = path.resolve(__dirname, "..");
const automationSource = fs.readFileSync(
  path.join(root, "src/content/automation.js"),
  "utf8",
);
const skipIntro = {
  selectors: ["button[aria-label*='Skip Intro' i]", "[class*='skip-intro' i]"],
  text: ["Skip Intro"],
};

async function loadPage(browser, body) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.setContent(`<!doctype html><body style="margin:0">${body}</body>`);
  await page.addScriptTag({ content: automationSource });
  return page;
}

async function clickAction(page, action, options) {
  return page.evaluate(
    ({ action, options }) => {
      const scope = options.scope ? document.querySelector(options.scope) : undefined;
      const target = WatchDashAutomation.findActionTarget(action, {
        textFallbackRoot: scope,
      });
      if (target) {
        WatchDashAutomation.clickElement(target);
      }
      return { target: target ? target.id || target.tagName : null, clicked: window.clicked || null };
    },
    { action, options: options || {} },
  );
}

async function testClicksControlInsideMatchedWrapper(browser) {
  const page = await loadPage(
    browser,
    `<div class="skip-intro-wrapper" style="padding:8px">
      <button id="control" onclick="window.clicked = this.id">Skip Intro</button>
    </div>`,
  );
  assert.deepStrictEqual(await clickAction(page, skipIntro), {
    target: "control",
    clicked: "control",
  });
}

async function testClicksButtonThatOwnsMatchedIcon(browser) {
  const page = await loadPage(
    browser,
    `<button id="control" onclick="window.clicked = this.id">
      <svg class="icon-skip-intro" width="20" height="20"><rect width="20" height="20"/></svg>
      Skip
    </button>`,
  );
  assert.deepStrictEqual(await clickAction(page, skipIntro), {
    target: "control",
    clicked: "control",
  });
}

async function testClicksMatchedElementWithItsOwnHandler(browser) {
  const page = await loadPage(
    browser,
    `<div id="control" class="skip-intro" style="width:80px;height:30px"
      onclick="window.clicked = this.id">Skip</div>`,
  );
  assert.deepStrictEqual(await clickAction(page, skipIntro), {
    target: "control",
    clicked: "control",
  });
}

async function testTextFallbackStaysInsidePlayer(browser) {
  const page = await loadPage(
    browser,
    `<button id="outside" onclick="window.clicked = this.id">Skip Intro</button>
    <div id="player"><video width="320" height="180"></video></div>`,
  );
  assert.deepStrictEqual(await clickAction(page, skipIntro, { scope: "#player" }), {
    target: null,
    clicked: null,
  });
}

async function testVisibilityUsesRealLayout(browser) {
  const cases = {
    plain: ["", true],
    "display none": ["display:none", false],
    "visibility hidden": ["visibility:hidden", false],
    "opacity zero": ["opacity:0", false],
    "zero size": ["width:0;height:0;padding:0;border:0;overflow:hidden", false],
    "past the right edge": ["position:fixed;left:1400px;top:10px", false],
    "above the viewport": ["position:fixed;left:10px;top:-100px", false],
    "half off the left edge": ["position:fixed;left:-30px;top:300px;width:80px", true],
  };
  const page = await loadPage(
    browser,
    Object.entries(cases)
      .map(([name, [style]], index) => `<button id="b${index}" style="${style}">${name}</button>`)
      .join(""),
  );
  const seen = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button"), (button) =>
      WatchDashAutomation.isVisibleElement(button),
    ),
  );
  assert.deepStrictEqual(
    Object.fromEntries(Object.keys(cases).map((name, index) => [name, seen[index]])),
    Object.fromEntries(Object.entries(cases).map(([name, [, visible]]) => [name, visible])),
  );
}

async function testOverlayHitTesting(browser) {
  const page = await loadPage(
    browser,
    `<button id="covered">Skip</button>
    <div style="position:fixed;left:0;top:0;width:200px;height:100px"></div>
    <button id="passthrough" style="position:fixed;left:300px;top:0">Skip</button>
    <div style="position:fixed;left:300px;top:0;width:200px;height:100px;pointer-events:none"></div>
    <span id="host" style="position:fixed;left:600px;top:0"></span>`,
  );
  const seen = await page.evaluate(() => {
    const shadow = document.getElementById("host").attachShadow({ mode: "open" });
    shadow.innerHTML = "<button>Skip</button>";
    return {
      covered: WatchDashAutomation.isVisibleElement(document.getElementById("covered")),
      passthrough: WatchDashAutomation.isVisibleElement(document.getElementById("passthrough")),
      shadow: WatchDashAutomation.isVisibleElement(shadow.querySelector("button")),
    };
  });
  assert.deepStrictEqual(seen, { covered: false, passthrough: true, shadow: true });
}

const tests = [
  testClicksControlInsideMatchedWrapper,
  testClicksButtonThatOwnsMatchedIcon,
  testClicksMatchedElementWithItsOwnHandler,
  testTextFallbackStaysInsidePlayer,
  testVisibilityUsesRealLayout,
  testOverlayHitTesting,
];

(async () => {
  const browser = await chromium.launch();
  let failed = 0;

  try {
    for (const test of tests) {
      try {
        await test(browser);
      } catch (error) {
        failed += 1;
        console.error(`${test.name} failed:\n${error.message}\n`);
      }
    }
  } finally {
    await browser.close();
  }

  if (failed > 0) {
    process.exitCode = 1;
    return;
  }

  console.log(`browser tests passed (${tests.length})`);
})();
