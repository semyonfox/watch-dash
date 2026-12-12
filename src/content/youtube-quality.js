// runs in the page's main world, the only place youtube's player api is
// reachable. it gets no extension apis, so youtube.js publishes the target on
// <html data-watch-dash-quality> and this applies it when a video loads
(function watchDashYouTubeQuality() {
  if (window.watchDashYouTubeQuality) {
    return;
  }

  window.watchDashYouTubeQuality = true;

  const levels = [
    [2160, "hd2160"],
    [1440, "hd1440"],
    [1080, "hd1080"],
    [720, "hd720"],
    [480, "large"],
    [360, "medium"],
    [240, "small"],
    [144, "tiny"],
  ];

  function apply() {
    const target = Number(document.documentElement.dataset.watchDashQuality);
    const player = document.getElementById("movie_player");

    if (!target || !player || typeof player.setPlaybackQualityRange !== "function") {
      return;
    }

    const available = typeof player.getAvailableQualityLevels === "function" ? player.getAvailableQualityLevels() : [];
    const level = levels.find(([height, name]) => height <= target && available.includes(name));

    // the target is a ceiling, so a 720p video stays at 720p under a 1080p target
    if (level && player.getPlaybackQuality() !== level[1]) {
      player.setPlaybackQualityRange(level[1], level[1]);
    }
  }

  document.addEventListener(
    "loadedmetadata",
    (event) => {
      if (event.target.localName === "video") {
        // the player lists its levels a moment after the element has metadata
        setTimeout(apply, 500);
      }
    },
    true,
  );

  new MutationObserver(apply).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-watch-dash-quality"],
  });
})();
