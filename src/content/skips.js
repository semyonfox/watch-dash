(function watchDashSkips(root) {
  const core = root.WatchDash;

  if (!core || root.WatchDashSkipsLoaded) {
    return;
  }

  root.WatchDashSkipsLoaded = true;

  const checkDelayMs = 400;
  const shadowPollMs = 1000;
  const bitrateTries = 10;

  const kinds = {
    intro: { settings: ["skipIntro"], label: "Skipped intro", cooldownMs: 3000 },
    recap: { settings: ["skipRecap"], label: "Skipped recap", cooldownMs: 3000 },
    // some players give us one unlabelled button for both
    skip: { settings: ["skipIntro", "skipRecap"], label: "Skipped", cooldownMs: 3000 },
    next: { settings: ["autoNext"], label: "Next episode", cooldownMs: 10000 },
    stillHere: { settings: ["skipStillHere"], label: "Kept playing", cooldownMs: 3000 },
    adSkip: { settings: ["adSpeedup"], label: "Skipped ad", cooldownMs: 3000 },
  };

  const primeVideo = {
    name: "Prime Video",
    buttons: [
      { kind: "skip", selector: ".atvwebplayersdk-skipelement-button" },
      { kind: "next", selector: ".atvwebplayersdk-nextupcard-button" },
      { kind: "adSkip", selector: ".adSkipButton.skippable" },
    ],
    ads: [{ selector: ".atvwebplayersdk-ad-timer-remaining-time, .atvwebplayersdk-adtimeindicator-text" }],
    adMaxRate: 8,
  };

  // none of these players publish skip or ad timestamps, so everything here reads
  // their markup and is the part of WatchDash most likely to break. many selectors
  // come from Multi Skipper (MIT, copyright 2020 Pavel Bucka). " >>> " steps into
  // an open shadow root
  const sites = [
    {
      name: "Netflix",
      hosts: ["netflix.com"],
      buttons: [
        { kind: "intro", selector: "[data-uia='player-skip-intro']" },
        { kind: "intro", selector: "button[aria-label='Skip Intro']" },
        { kind: "recap", selector: "[data-uia='player-skip-recap'], [data-uia='player-skip-preplay']" },
        { kind: "next", selector: "[data-uia^='next-episode-seamless-button']" },
        { kind: "stillHere", selector: "[data-uia='interrupt-autoplay-continue']" },
      ],
      // unverified: this is the marker Multi Skipper uses on the ad tier
      ads: [{ selector: ".forward-anim" }],
    },
    { ...primeVideo, hosts: ["primevideo.com"] },
    {
      ...primeVideo,
      hosts: ["amazon.com", "amazon.co.uk", "amazon.de", "amazon.ca", "amazon.co.jp", "amazon.in", "amazon.com.mx"],
      // the same hosts sell everything else, sometimes behind a language prefix
      path: /^(\/-\/[a-z_]+)?\/(gp\/video|video\/detail|detail|amazonvideo|primevideo)\//i,
    },
    {
      name: "Disney+",
      hosts: ["disneyplus.com"],
      buttons: [
        { kind: "intro", selector: ".skip__button", text: /skip intro/i },
        { kind: "recap", selector: ".skip__button", text: /skip recap/i },
        { kind: "skip", selector: "skip-overlay >>> skip-button >>> button" },
        { kind: "next", selector: ".skip__button", text: /next episode/i },
        { kind: "next", selector: "[data-testid='up-next-play-button'], [data-gv2elementkey='playNext']" },
        { kind: "next", selector: "up-next-lite-v1 >>> button" },
      ],
      ads: [{ selector: ".overlay_interstitials__badge, ad-badge-overlay" }],
      shadow: true,
    },
    {
      name: "Max",
      hosts: ["max.com", "hbomax.com"],
      buttons: [
        { kind: "intro", selector: "[data-testid='player-ux-skip-button']", text: /intro/i },
        { kind: "recap", selector: "[data-testid='player-ux-skip-button']", text: /recap|^\s*skip\s*$/i },
        { kind: "next", selector: "[data-testid='player-ux-up-next-button']" },
      ],
      ads: [{ selector: "[class*='AdOverlayContainer'], [data-testid='AdBanner']" }],
      // max's player stalls above 4x
      adMaxRate: 4,
    },
    {
      name: "Hulu",
      hosts: ["hulu.com"],
      buttons: [
        { kind: "intro", selector: "[data-testid='player-skip-button']", text: /skip intro/i },
        { kind: "recap", selector: "[data-testid='player-skip-button']", text: /skip recap/i },
        { kind: "next", selector: ".end-card__metadata-area-play-button" },
        { kind: "next", selector: ".EndCardButton--active:not([aria-label='WATCH CREDITS'])" },
      ],
      ads: [{ selector: ".AdUnitView__adBar" }],
      adMaxRate: 8,
    },
    {
      name: "Peacock",
      hosts: ["peacocktv.com"],
      buttons: [
        { kind: "intro", selector: "[aria-label='Skip Intro']" },
        { kind: "recap", selector: "[aria-label='Skip Recap']" },
        { kind: "next", selector: "[data-test-id='autobinge-card']" },
      ],
      ads: [{ selector: ".countdown__remaining-time" }],
    },
    {
      name: "Paramount+",
      hosts: ["paramountplus.com"],
      buttons: [
        { kind: "intro", selector: "[aria-label='Skip Intro']:not(.disabled)" },
        { kind: "next", selector: ".watch-now-btn" },
      ],
      ads: [{ selector: "[data-role='adContainer'], lima-video, video[title='Advertisement']" }],
    },
    {
      name: "Apple TV+",
      hosts: ["tv.apple.com"],
      buttons: [
        { kind: "skip", selector: "amp-skip-intro .skip__button" },
        { kind: "next", selector: ".post-play__cta-button" },
        { kind: "next", selector: "amp-up-next >>> .up-next__button" },
      ],
      ads: [],
      shadow: true,
    },
    {
      name: "Crunchyroll",
      hosts: ["crunchyroll.com"],
      buttons: [],
      // the player and its ads run in a static.crunchyroll.com iframe, which the
      // manifest injects into with all_frames
      ads: [{ selector: "[data-testid='vilos-ad_label'], video[title='Advertisement']" }],
    },
    {
      name: "Tubi",
      hosts: ["tubitv.com", "tubi.tv"],
      buttons: [],
      ads: [{ selector: "[data-id='adComponent'] video" }],
    },
    {
      name: "Pluto TV",
      hosts: ["pluto.tv"],
      buttons: [
        { kind: "intro", selector: "button[aria-label='Skip Intro']" },
        { kind: "recap", selector: "button[aria-label='Skip Recap']" },
        { kind: "intro", selector: "button[aria-label='Skip']", text: /skip intro/i },
        { kind: "recap", selector: "button[aria-label='Skip']", text: /skip recap/i },
        { kind: "next", selector: "a[class*='extEpisode'], button[aria-label^='Next']" },
      ],
      ads: [{ selector: "[class^='adPodProgressIndicator'], .ad-info-manager-circular-loader-copy", text: /\d/ }],
      adMaxRate: 8,
    },
    {
      name: "Jellyfin",
      // self-hosted on any address, so the app's own markup identifies it.
      // selectors come from WatchDash v1's jellyfin adapter
      detect: () =>
        Boolean(document.querySelector("meta[name='application-name'][content*='Jellyfin' i]")),
      buttons: [
        { kind: "intro", selector: ".btnSkipIntro, button[title*='Skip Intro' i]" },
        { kind: "recap", selector: ".btnSkipRecap, button[title*='Skip Recap' i]" },
        { kind: "next", selector: ".btnSkipCredits, button[title*='Skip Credits' i]" },
        // not .btnNextTrack, which sits in the player controls the whole episode
        { kind: "next", selector: ".upNextDialog .btnStartNow" },
      ],
      ads: [],
    },
    {
      name: "Adult Swim",
      hosts: ["adultswim.com"],
      buttons: [],
      ads: [{ selector: ".tui-ad-slate__countdown, .as-ad-countdown", text: /\d/ }],
    },
  ];

  const host = location.hostname;
  const site = sites.find((candidate) =>
    candidate.detect
      ? candidate.detect()
      : candidate.hosts.some((name) => host === name || host.endsWith(`.${name}`)),
  );

  if (!site) {
    return;
  }

  const lastClickAt = new Map();
  let checkScheduled = false;

  function findAll(selector) {
    const steps = selector.split(" >>> ");
    let scopes = [document];

    for (const [index, step] of steps.entries()) {
      const found = scopes.flatMap((scope) => Array.from(scope.querySelectorAll(step)));
      if (index === steps.length - 1) {
        return found;
      }
      scopes = found.map((element) => element.shadowRoot).filter(Boolean);
    }

    return [];
  }

  // players fade controls out with opacity and aria-hidden rather than removing them
  function isShown(element) {
    return (
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !element.closest("[aria-hidden='true']")
    );
  }

  function buttonText(element) {
    return `${element.getAttribute("aria-label") || ""} ${element.textContent || ""}`.trim();
  }

  function findShown(rule) {
    return findAll(rule.selector).find(
      (element) => isShown(element) && (!rule.text || rule.text.test(buttonText(element))),
    );
  }

  function skipKind(element) {
    const text = buttonText(element);
    if (/\bintro\b/i.test(text)) return "intro";
    if (/\brecap\b/i.test(text)) return "recap";
    return "skip";
  }

  function isPlayerPage() {
    return !site.path || site.path.test(location.pathname);
  }

  function check() {
    // read on every check, since the page can change path without a load
    const playerPage = isPlayerPage();
    core.setPlayerPage(playerPage);

    if (!playerPage) {
      core.setAd(false);
      return;
    }

    const settings = core.getSettings();

    core.setAd(
      site.ads.some((rule) => findShown(rule)),
      site.adMaxRate,
    );

    if (!settings.enabled) {
      return;
    }

    const now = Date.now();

    for (const button of site.buttons) {
      const element = findShown(button);
      if (!element) {
        continue;
      }

      const action = button.kind === "skip" ? skipKind(element) : button.kind;
      const kind = kinds[action];
      if (!kind.settings.some((name) => settings[name]) || now - (lastClickAt.get(action) || 0) < kind.cooldownMs) {
        continue;
      }

      lastClickAt.set(action, now);
      element.click();
      core.toast(kind.label);
    }
  }

  function scheduleCheck() {
    if (checkScheduled) {
      return;
    }

    checkScheduled = true;
    setTimeout(() => {
      checkScheduled = false;
      check();
    }, checkDelayMs);
  }

  // netflix's hidden stream menu (ctrl+alt+shift+s) can pin the top bitrate the
  // player was offered. it never adds rungs the browser isn't allowed, so on linux
  // chromium this stays capped at 720p
  function pinNetflixBitrate(video, source, attempt = 0) {
    const settings = core.getSettings();
    if (!settings.enabled || !settings.netflixTopBitrate || !video.isConnected || video.currentSrc !== source) {
      return;
    }

    const override = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Override",
    );

    if (!override) {
      if (attempt === 0) {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "S",
            code: "KeyS",
            keyCode: 83,
            ctrlKey: true,
            altKey: true,
            shiftKey: true,
            bubbles: true,
          }),
        );
      }
      if (attempt < bitrateTries) {
        setTimeout(() => pinNetflixBitrate(video, source, attempt + 1), 200);
      }
      return;
    }

    let panel = override.parentElement;
    while (panel && !panel.querySelector("select")) {
      panel = panel.parentElement;
    }

    for (const select of panel ? panel.querySelectorAll("select") : []) {
      if (/bitrate/i.test(select.parentElement.textContent) && select.options.length) {
        select.selectedIndex = select.options.length - 1;
      }
    }

    override.click();
  }

  const pinnedSources = new WeakMap();

  core.onVideoEvent(["loadedmetadata"], (video) => {
    const settings = core.getSettings();

    if (
      site.name === "Netflix" &&
      settings.enabled &&
      settings.netflixTopBitrate &&
      pinnedSources.get(video) !== video.currentSrc
    ) {
      pinnedSources.set(video, video.currentSrc);
      pinNetflixBitrate(video, video.currentSrc);
    }
  });

  // mutations cover prompts that appear while paused, timeupdate covers the rest
  // while playing; both are coalesced into one check
  new MutationObserver(scheduleCheck).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "aria-hidden"],
  });

  core.onVideoEvent(["play", "pause", "ended", "timeupdate"], scheduleCheck);

  // changes inside shadow roots never reach the observer above
  if (site.shadow) {
    setInterval(() => {
      if (document.visibilityState === "visible") {
        check();
      }
    }, shadowPollMs);
  }

  core.setPlatform(site.name);
  core.setPlayerPage(isPlayerPage());
  core.onSettings(scheduleCheck);
  scheduleCheck();
})(globalThis);
