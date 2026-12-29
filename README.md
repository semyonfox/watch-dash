# WatchDash: Speed Control & Auto Skip

Manifest V3 browser extension for Chrome, Edge, Brave and Firefox 128+. It does four things:

- **Speed that sticks.** Set a speed once and WatchDash keeps it per site, across episodes and player reloads.
- **Ad fast-forward.** While YouTube, Prime Video, Disney+, Max, Hulu, Peacock, Paramount+, Crunchyroll, Tubi, Pluto TV or Adult Swim shows an ad, the video plays at 16x (configurable, capped lower where the player stalls), muted. Your speed and sound come back when the ad ends.
- **Intro, recap and credits skips.** The player's own skip intro, skip recap, next episode and "still watching?" buttons are clicked on Netflix, Prime Video, Disney+, Max, Hulu, Peacock, Paramount+, Apple TV+, Pluto TV and Jellyfin.
- **SponsorBlock on YouTube.** Opt-in segments (sponsors, intros, outros and more) are skipped by timestamp.

It's meant to replace Multi Skipper, Netflix Speeder and Netflix - higher quality. Those three ship the same data-collection SDK, which uses your logged-in session to pull your name, email and viewing history from each service and upload it. The two Netflix ones do this by default. Multi Skipper holds its features back until you agree to "share anonymous viewing insights". WatchDash has no server and sends nothing except the optional SponsorBlock lookup.

Choose a preset, move the slider or click the speed to type an exact value from 0.25× to 16×. The popup shows what the player is doing, the resolution the browser is decoding and how many frames it has dropped. During an ad, the big number is the speed playback will return to. Open **Advanced** to change defaults, ads, skips, YouTube quality and hotkeys. Settings saved by v1 carry over on update, including custom sites, disabled sites, per-site speeds and hotkey bindings.

v1 tried to cover 15 streaming platforms by polling the page and clicking whatever looked like a button. Every site redesign broke it, and every fix added another heuristic. v2 reacts to the video element's own events and claims less. The v1 docs and audits are in [docs/archive/v1](docs/archive/v1).

## How it works

`src/content/core.js` listens for media events in the capture phase on every supported site. It applies your speed on `loadedmetadata` and `play`. It tracks `emptied`, `loadstart`, `seeking`, `seeked`, `waiting` and `playing` to tell when the player is busy. A new episode can reset the speed between `emptied` and `loadstart`. The core never polls. It handles three kinds of `ratechange`.

1. The echo of WatchDash's own write. Ignored.
2. You picking a speed in the site's own menu (the page has a fresh user gesture and the player isn't loading, seeking or buffering). WatchDash follows it for the tab but doesn't save it.
3. The player resetting the speed. WatchDash puts your speed back, up to four times per load or seek. After that the player wins instead of the two fighting forever.

The loading, seeking and buffering check matters because many players re-assert their own rate after a seek, and the click or arrow key that caused the seek still counts as a fresh gesture.

Only the popup, the hotkeys and the browser commands save a site speed. Turning WatchDash off only undoes speeds it set itself.

`src/content/youtube.js` watches the `class` attribute of `#movie_player` for `ad-showing`. During an ad it overrides the core's speed and mutes the ad. When the ad ends it clears the override, and the core restores your speed. Once YouTube shows its skip button, WatchDash ends the ad by seeking to its end. It never clicks the button: YouTube checks `isTrusted` on that click and reports a scripted one to its ad block detection. It also fetches SponsorBlock segments when a video loads and seeks past one when playback enters it. At 16x the browser's `timeupdate` only fires every 4 seconds of video, so a segment about to start gets its own timer. It never seeks while paused or during an ad.

Ads on every site go through the same path. A site module reports whether an ad is on screen (`core.setAd`), and the core owns the speed override and the muting. A fresh ad element that starts mid-ad gets the same treatment.

`src/content/skips.js` is a table of sites. Each entry lists the buttons to click and the markers that mean an ad is on screen. Checks run off a coalesced `MutationObserver` plus `timeupdate`, so prompts that show while paused still get answered. Sites whose buttons live in shadow roots (Disney+, Apple TV+) also get a 1-second check while the tab is visible. These players publish no timestamps, so this table is the part of WatchDash most likely to break after a site redesign. Many of the selectors come from Multi Skipper (MIT, copyright 2020 Pavel Bucka).

Jellyfin is self-hosted, so the skips table finds it by the app's own `application-name` meta tag rather than a hostname. It works on localhost out of the box and on any other address after **Enable on this site**.

The **YouTube quality ceiling** is applied by `src/content/youtube-quality.js`, which runs in the page's main world because YouTube's player API isn't reachable from a content script. It picks the best level at or below the ceiling when a video loads. `youtube.js` hands it the setting through a `data-watch-dash-quality` attribute on `<html>`.

**Netflix: pin top bitrate** is off by default. It opens Netflix's hidden stream menu (Ctrl+Alt+Shift+S) once per video and picks the highest bitrate offered. It can't add resolutions the browser isn't licensed for: Chromium on Linux stays at 720p.

## Hotkeys

On a page with a visible video, while not typing:

- `+` or `=` faster
- `-` slower
- `\` reset to 1x

Rebind or turn off each one under **Advanced** in the popup. Bindings with Alt record the physical key, so they work on any layout. Browser-level shortcuts (`Alt+.` and `Alt+,` by default) can be changed at `chrome://extensions/shortcuts`.

## Sites

Speed control runs on Netflix, Prime Video (including the video pages of Amazon's shops), Disney+, Max, Hulu, Apple TV+, Peacock, Paramount+, YouTube, Crunchyroll, Tubi, The Roku Channel, Pluto TV, Adult Swim and localhost. On any other site, click **Enable on this site** in the popup. That grants access to that one origin and registers the speed core and skips table there. Turn off the switch next to the site name to pause WatchDash there. To remove the permission, open **Advanced** and choose **Remove access to this site**.

## Privacy

There's no WatchDash server. Settings live in browser sync storage, and per-site speeds live in local storage.

SponsorBlock is off by default. When you turn it on, the service worker asks `sponsor.ajay.app` for segments using only the first 4 hex characters of the video ID's SHA-256. That covers a bucket of videos, so the server can't tell which one you're watching. Segment data comes from the [SponsorBlock](https://sponsor.ajay.app) community under CC BY-NC-SA 4.0.

The popup's readout font is [Martian Mono](https://github.com/evilmartians/mono), bundled under the SIL Open Font License (`src/assets/fonts/OFL.txt`).

## Load unpacked

1. Open `chrome://extensions`, `brave://extensions` or `edge://extensions`.
2. Turn on Developer mode.
3. Choose **Load unpacked** and pick this folder.

## Check

```sh
npm install
npx playwright-core install chromium-headless-shell
npm run check
```

`npm run check` validates the manifest and file references, enforces the file size and comment baselines, then runs the Node and browser suites. The Node suites run the real scripts against a fake page: `scripts/test-playback.js` covers speed, hotkeys and ad speed, `scripts/test-skips.js` covers skip buttons, streaming ads and SponsorBlock, and `scripts/test-settings.js` covers stored settings and enabled sites. `scripts/test-browser.js` runs the content scripts in headless Chromium against real video elements, for behaviour a fake page can't prove, such as YouTube's skip button and players that reset speed after a seek. There's no build step: the files in this folder are the extension.

`npm install` also points Git at `.githooks/`, whose pre-commit hook blocks staged files over 5,000 tokens (bytes / 4). Files already over the limit are listed in `scripts/token-size-baseline.json` and may only shrink.
