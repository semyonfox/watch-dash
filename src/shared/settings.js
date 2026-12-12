(function registerWatchDashSettings(root) {
  const minSpeed = 0.25;
  const maxSpeed = 16;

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

  const defaults = Object.freeze({
    enabled: true,
    defaultSpeed: 1,
    speedStep: 0.1,
    rememberSiteSpeed: true,
    hotkeys: true,
    adSpeedup: true,
    adSpeed: 16,
    adMute: true,
    skipIntro: true,
    skipRecap: true,
    autoNext: true,
    skipStillHere: true,
    netflixTopBitrate: false,
    sponsorBlock: false,
    sponsorBlockCategories: Object.freeze(["sponsor", "selfpromo", "intro", "outro"]),
  });

  const numberRanges = Object.freeze({
    defaultSpeed: [minSpeed, maxSpeed],
    speedStep: [0.05, 1],
    adSpeed: [1, maxSpeed],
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

  // storage and messages are the only inputs, so anything unexpected falls back
  // to the default instead of being coerced
  function normalize(input) {
    const source = input && typeof input === "object" ? input : {};
    const result = {};

    for (const [key, fallback] of Object.entries(defaults)) {
      const value = source[key];

      if (typeof fallback === "boolean") {
        result[key] = typeof value === "boolean" ? value : fallback;
      } else if (typeof fallback === "number") {
        const [min, max] = numberRanges[key];
        result[key] = clampNumber(value, min, max, fallback);
      } else {
        result[key] = Array.isArray(value)
          ? sponsorBlockCategories.filter((category) => value.includes(category))
          : [...fallback];
      }
    }

    return result;
  }

  const api = Object.freeze({
    storageKey: "watchDashSettings",
    siteSpeedsKey: "watchDashSiteSpeeds",
    minSpeed,
    maxSpeed,
    defaults,
    sponsorBlockCategories,
    clampSpeed,
    normalize,
  });

  root.WatchDashSettings = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(globalThis);
