(function registerWatchDashPlaybackMode(root) {
  if (root.WatchDashPlaybackMode) {
    return;
  }

  // content is target-speed playback. ad means a YouTube ad boost is on the video.
  // site-off and extension-off from ad must restore. Staying on ad is the
  // transition that left 16x in place after the site or the extension was turned off.
  const stop = Object.freeze({ state: "content", effect: "stop" });
  const enforce = Object.freeze({ state: "content", effect: "enforce" });
  const boost = Object.freeze({ state: "ad", effect: "boost" });
  const restoreOff = Object.freeze({
    state: "content",
    effect: "restore",
    enforceSpeed: false,
  });
  const restoreOn = Object.freeze({
    state: "content",
    effect: "restore",
    enforceSpeed: true,
  });
  const steps = Object.freeze({
    content: Object.freeze({
      "not-ready": stop,
      "site-off": stop,
      "extension-off": stop,
      "ad-detected": boost,
      "ad-cleared": enforce,
      hold: enforce,
    }),
    ad: Object.freeze({
      "not-ready": restoreOff,
      "site-off": restoreOff,
      "extension-off": restoreOff,
      "ad-detected": boost,
      "ad-cleared": restoreOn,
    }),
  });

  function eventFor(input) {
    if (!input.storageReady) {
      return "not-ready";
    }

    if (input.siteDisabled) {
      return "site-off";
    }

    if (!input.enabled || !input.hasPlatform) {
      return "extension-off";
    }

    if (input.adShowing) {
      return "ad-detected";
    }

    if (input.wasAd) {
      return "ad-cleared";
    }

    return "hold";
  }

  function decide(input) {
    return transition(input.wasAd ? "ad" : "content", eventFor(input));
  }

  function transition(state, event, claimed) {
    const next = steps[state] && steps[state][event];

    if (!next || (claimed !== undefined && claimed !== next.state)) {
      const target = claimed !== undefined ? ` -> ${claimed}` : "";
      throw new Error(
        `illegal playback transition: ${state} + ${event}${target}`,
      );
    }

    return next;
  }

  root.WatchDashPlaybackMode = Object.freeze({
    decide,
    eventFor,
    transition,
  });
})(globalThis);
