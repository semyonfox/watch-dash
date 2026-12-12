(function registerSponsorBlock(root) {
  const apiBase = "https://sponsor.ajay.app/api/skipSegments/";
  const videoIdPattern = /^[\w-]{11}$/;
  const cacheTtlMs = 10 * 60 * 1000;
  const cacheLimit = 50;
  const cache = new Map();

  // the lookup sends only the first 4 hex chars of sha256(videoId), so the
  // server sees a bucket of videos rather than the one being watched
  async function hashPrefix(videoId) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(videoId));
    return Array.from(new Uint8Array(digest).slice(0, 2), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  }

  function parseSegments(entries, videoId) {
    if (!Array.isArray(entries)) {
      return [];
    }

    const entry = entries.find((candidate) => candidate && candidate.videoID === videoId);
    if (!entry || !Array.isArray(entry.segments)) {
      return [];
    }

    return entry.segments.flatMap((segment) => {
      const [start, end] = Array.isArray(segment && segment.segment) ? segment.segment : [];

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end <= start ||
        typeof segment.category !== "string" ||
        typeof segment.UUID !== "string" ||
        segment.actionType !== "skip"
      ) {
        return [];
      }

      return [{ start, end, category: segment.category, uuid: segment.UUID }];
    });
  }

  async function fetchSegments(videoId, categories, fetchImpl = fetch) {
    if (!videoIdPattern.test(videoId) || categories.length === 0) {
      return [];
    }

    const key = `${videoId}:${categories.join(",")}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < cacheTtlMs) {
      return cached.segments;
    }

    const params = new URLSearchParams({
      categories: JSON.stringify(categories),
      actionTypes: JSON.stringify(["skip"]),
    });
    const response = await fetchImpl(`${apiBase}${await hashPrefix(videoId)}?${params}`);

    // 404 is the api's way of saying no segments exist yet
    if (response.status === 404) {
      return remember(key, []);
    }

    if (!response.ok) {
      throw new Error(`SponsorBlock responded ${response.status}`);
    }

    return remember(key, parseSegments(await response.json(), videoId));
  }

  function remember(key, segments) {
    if (cache.size >= cacheLimit) {
      cache.delete(cache.keys().next().value);
    }

    cache.set(key, { at: Date.now(), segments });
    return segments;
  }

  const api = Object.freeze({ fetchSegments, parseSegments, hashPrefix });
  root.WatchDashSponsorBlock = api;

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(globalThis);
