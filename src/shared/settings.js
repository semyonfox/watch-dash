(function registerWatchDashSettings(root) {
  const minSpeed = 0.25;
  const maxSpeed = 16;
  const maxDisabledSites = 50;

  const sponsorBlockCategories = Object.freeze([
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "preview",
    "filler",
    "music_offtopic",
  ]);

  const youtubeQualities = Object.freeze(["auto", "2160", "1440", "1080", "720", "480"]);

  const defaults = Object.freeze({
    enabled: true,
    defaultSpeed: 1,
    speedStep: 0.1,
    rememberSiteSpeed: true,
    hotkeys: true,
    increaseKey: "key:+",
    decreaseKey: "key:-",
    resetKey: "key:\\",
    adSpeedup: true,
    adSpeed: 16,
    adMute: true,
    skipIntro: true,
    skipRecap: true,
    autoNext: true,
    skipStillHere: true,
    netflixTopBitrate: false,
    youtubeQuality: "auto",
    sponsorBlock: false,
    sponsorBlockCategories: Object.freeze(["sponsor", "selfpromo", "intro", "outro"]),
    disabledSites: Object.freeze([]),
  });

  const numberRanges = Object.freeze({
    defaultSpeed: [minSpeed, maxSpeed],
    speedStep: [0.05, 1],
    adSpeed: [1, maxSpeed],
  });

  // v1 stored different names under the same storage key. the update
  // migration runs through normalize, so dropping these loses those choices
  const v1Names = Object.freeze({
    defaultSpeed: "targetSpeed",
    adSpeedup: "youtubeAdSpeedup",
    adSpeed: "youtubeAdSpeed",
    skipIntro: "skipIntros",
    skipRecap: "skipRecaps",
    autoNext: "autoNextEpisode",
    skipStillHere: "continuePlaying",
    increaseKey: "increaseHotkey",
    decreaseKey: "decreaseHotkey",
    resetKey: "resetHotkey",
  });

  function clampSpeed(value, fallback = 1) {
    return clampNumber(value, minSpeed, maxSpeed, fallback);
  }

  function clampNumber(value, min, max, fallback) {
    const number = typeof value === "number" ? value : Number.NaN;
    if (!Number.isFinite(number)) {
      return fallback;
    }

    // two decimals keeps stepped values from drifting into 1.2000000000000002
    return Math.round(Math.min(max, Math.max(min, number)) * 100) / 100;
  }

  // a binding is "key:<KeyboardEvent.key>" or "code:<KeyboardEvent.code>", with
  // optional Alt+ and Shift+ prefixes. an empty string turns the hotkey off
  function parseHotkey(binding) {
    const match = /^(Alt\+)?(Shift\+)?(key|code):(.{1,30})$/.exec(binding);
    return match ? { alt: Boolean(match[1]), shift: Boolean(match[2]), kind: match[3], value: match[4] } : null;
  }

  function matchesHotkey(event, binding) {
    const parsed = parseHotkey(binding);
    if (!parsed || event.ctrlKey || event.metaKey || Boolean(event.altKey) !== parsed.alt) {
      return false;
    }

    // event.key already folds shift in ("+" is shift and "="), so only physical
    // code bindings compare it
    if (parsed.kind === "code" && Boolean(event.shiftKey) !== parsed.shift) {
      return false;
    }

    return event[parsed.kind] === parsed.value;
  }

  // alt combinations record the physical key, since alt turns letters into
  // symbols on macOS and some layouts
  function hotkeyFromEvent(event) {
    if (event.altKey) {
      return `Alt+${event.shiftKey ? "Shift+" : ""}code:${event.code}`;
    }
    return `key:${event.key}`;
  }

  const codeLabels = Object.freeze({
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
  });

  function describeHotkey(binding) {
    const parsed = parseHotkey(binding);
    if (!parsed) {
      return "Off";
    }

    const value =
      parsed.kind === "code" ? codeLabels[parsed.value] || parsed.value.replace(/^(Key|Digit)/, "") : parsed.value;
    return [parsed.alt && "Alt", parsed.shift && "Shift", value === " " ? "Space" : value].filter(Boolean).join("+");
  }

  function siteKey(hostname) {
    return String(hostname || "").toLowerCase().replace(/^www\./, "");
  }

  // a site switched off covers its subdomains, which is where crunchyroll's
  // player iframe runs while the popup only sees the tab's host
  function siteCovers(site, host) {
    return host === site || host.endsWith(`.${site}`);
  }

  function normalizeSites(value) {
    if (!Array.isArray(value)) {
      return [];
    }

    // v1 kept full origins, v2 keeps hosts like the per-site speeds do
    const hosts = value.flatMap((entry) => {
      if (typeof entry !== "string") {
        return [];
      }
      try {
        return [siteKey(entry.includes("://") ? new URL(entry).hostname : entry)];
      } catch {
        return [];
      }
    });

    return [...new Set(hosts.filter((host) => /^[a-z0-9.-]{1,253}$/.test(host)))].slice(-maxDisabledSites);
  }

  // storage and messages are the only inputs, so anything unexpected falls back
  // to the default instead of being coerced
  function normalize(input) {
    const source = input && typeof input === "object" ? input : {};
    const result = {};

    for (const [key, fallback] of Object.entries(defaults)) {
      const value = key in source || !v1Names[key] ? source[key] : source[v1Names[key]];

      if (typeof fallback === "boolean") {
        result[key] = typeof value === "boolean" ? value : fallback;
      } else if (typeof fallback === "number") {
        const [min, max] = numberRanges[key];
        result[key] = clampNumber(value, min, max, fallback);
      } else if (key.endsWith("Key")) {
        result[key] = value === "" || (typeof value === "string" && parseHotkey(value)) ? value : fallback;
      } else if (key === "youtubeQuality") {
        result[key] = youtubeQualities.includes(value) ? value : fallback;
      } else if (key === "disabledSites") {
        result[key] = normalizeSites(key in source ? value : source.disabledOrigins);
      } else {
        result[key] = Array.isArray(value)
          ? sponsorBlockCategories.filter((category) => value.includes(category))
          : [...fallback];
      }
    }

    // v1 applied its quality target whenever its youtube quality switch was on
    if (!("youtubeQuality" in source) && source.youtubeQualityControls === true) {
      const height = String(source.qualityTargetHeight);
      result.youtubeQuality = youtubeQualities.includes(height) ? height : defaults.youtubeQuality;
    }

    return result;
  }

  const api = Object.freeze({
    storageKey: "watchDashSettings",
    siteScriptFiles: Object.freeze(["src/shared/settings.js", "src/content/core.js", "src/content/skips.js"]),
    siteSpeedsKey: "watchDashSiteSpeeds",
    maxSpeed,
    defaults,
    sponsorBlockCategories,
    clampSpeed,
    normalize,
    siteKey,
    siteCovers,
    matchesHotkey,
    hotkeyFromEvent,
    describeHotkey,
  });

  root.WatchDashSettings = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(globalThis);
