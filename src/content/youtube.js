(function watchDashYouTube(root) {
  const core = root.WatchDash;

  if (!core || root.WatchDashYouTubeLoaded) {
    return;
  }

  root.WatchDashYouTubeLoaded = true;
  core.setPlatform("YouTube");

  // youtube's own player class is the one ad signal that has stayed stable
  const adClasses = ["ad-showing", "ad-interrupting"];
  const segmentEndMarginSeconds = 0.3;
  const adSkipButtons = ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern";
  const adSkipCooldownMs = 1000;
  // timeupdate fires about every 250ms of wall time, which is 4 seconds of video
  // at 16x, so a segment starting before the next one gets its own timer
  const segmentLookaheadMs = 300;
  const categoryLabels = {
    sponsor: "sponsor",
    selfpromo: "self-promo",
    interaction: "interaction reminder",
    intro: "intro",
    outro: "outro",
    preview: "preview",
    filler: "filler",
    music_offtopic: "non-music section",
  };

  const adObserver = new MutationObserver(updateAdState);
  const skipped = new Set();

  let player = null;
  let adShowing = false;
  let lastAdSkipAt = 0;
  let segmentKey = null;
  let segments = [];
  let segmentTimer = null;

  // #movie_player only exists on watch pages and can be replaced, so it is
  // re-resolved whenever a video loads instead of polled for
  function watchPlayer() {
    const next = document.getElementById("movie_player");
    if (next === player) {
      return;
    }

    adObserver.disconnect();
    player = next;

    if (player) {
      adObserver.observe(player, { attributes: true, attributeFilter: ["class"] });
    }

    updateAdState();
  }

  function updateAdState() {
    adShowing = Boolean(player && adClasses.some((name) => player.classList.contains(name)));
    core.setAd(adShowing);
  }

  function currentVideoId() {
    const url = new URL(location.href);
    const pathMatch = url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/);
    const id = url.searchParams.get("v") || (pathMatch && pathMatch[1]);
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }

  async function loadSegments() {
    const settings = core.getSettings();
    const videoId = settings.enabled && settings.sponsorBlock ? currentVideoId() : null;
    const categories = settings.sponsorBlockCategories;
    const key = videoId && categories.length ? `${videoId}:${categories.join(",")}` : null;

    if (key === segmentKey) {
      return;
    }

    segmentKey = key;
    segments = [];
    skipped.clear();

    if (!key) {
      return;
    }

    try {
      const response = await chrome.runtime.sendMessage({
        type: "watch-dash:sponsorblock",
        videoId,
        categories,
      });

      // a newer video may have loaded while this lookup was in flight
      if (segmentKey === key && response && Array.isArray(response.segments)) {
        segments = response.segments;
      }
    } catch {
      // no segments is the safe outcome
    }
  }

  // the skip button shows after five seconds of ad time, which at 16x is about
  // a third of a second, so fast-forward and the skip work together. the button
  // itself is never clicked: youtube checks isTrusted, and an untrusted click is
  // reported as an abnormality to its ad block detection instead of skipping.
  // ending the ad by seeking is the one route that works from an extension
  function skipAd(video) {
    const settings = core.getSettings();
    const now = Date.now();

    if (
      !adShowing ||
      !settings.enabled ||
      !settings.adSpeedup ||
      now - lastAdSkipAt < adSkipCooldownMs ||
      !player.contains(video) ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0
    ) {
      return;
    }

    const button = player.querySelector(adSkipButtons);
    if (!button || !button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return;
    }

    lastAdSkipAt = now;
    video.currentTime = video.duration;
    core.toast("Skipped ad");
  }

  function skipSegment(video) {
    if (!segments.length || adShowing || video.paused || !video.closest("#movie_player")) {
      return;
    }

    const time = video.currentTime;

    // seeking back before a segment arms it again; seeking into it means the
    // viewer wants to watch it
    for (const segment of segments) {
      if (time < segment.start - 1) {
        skipped.delete(segment.uuid);
      }
    }

    const segment = segments.find(
      (candidate) =>
        time >= candidate.start &&
        time < candidate.end - segmentEndMarginSeconds &&
        !skipped.has(candidate.uuid),
    );

    if (!segment) {
      return;
    }

    skipped.add(segment.uuid);
    video.currentTime = segment.end;
    core.toast(`Skipped ${categoryLabels[segment.category] || segment.category}`);
  }

  function scheduleSegment(video) {
    clearTimeout(segmentTimer);

    if (!segments.length || adShowing || video.paused || video.playbackRate <= 0) {
      return;
    }

    const time = video.currentTime;
    const nextStart = Math.min(
      ...segments.filter((segment) => segment.start > time && !skipped.has(segment.uuid)).map((segment) => segment.start),
    );
    const delayMs = ((nextStart - time) / video.playbackRate) * 1000;

    // a few ms late is better than early, which would leave the segment to the
    // next timeupdate
    if (delayMs < segmentLookaheadMs) {
      segmentTimer = setTimeout(() => skipSegment(video), delayMs + 20);
    }
  }

  for (const type of ["loadedmetadata", "play"]) {
    document.addEventListener(
      type,
      (event) => {
        if (core.isVideo(event.target)) {
          watchPlayer();
          loadSegments();
        }
      },
      true,
    );
  }

  document.addEventListener(
    "timeupdate",
    (event) => {
      if (core.isVideo(event.target)) {
        skipAd(event.target);
        skipSegment(event.target);
        scheduleSegment(event.target);
      }
    },
    true,
  );

  // youtube-quality.js runs in the page and reads the target from here
  function publishQuality() {
    const settings = core.getSettings();
    document.documentElement.dataset.watchDashQuality =
      settings.enabled && settings.youtubeQuality !== "auto" ? settings.youtubeQuality : "";
  }

  core.onSettings(loadSegments);
  core.onSettings(publishQuality);

  watchPlayer();
  loadSegments();
  publishQuality();
})(globalThis);
