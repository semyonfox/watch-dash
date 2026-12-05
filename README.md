# WatchDash: Speed Control & Auto Skip

Manifest V3 browser extension for streaming playback utilities across the major web players. The current adapter set covers Netflix, Prime Video/Amazon, Disney+, HBO Max/Max, Hulu, Apple TV+, Peacock, Paramount+, YouTube, Crunchyroll, Tubi, The Roku Channel, Pluto TV, and local Jellyfin.

## Current Features

- Playback speed control from 0.25x to 16x.
- Presets and popup controls.
- Optional speed memory per platform or exact site origin. The global speed remains the fallback. Each map keeps its 20 most recently changed entries.
- Disable sites in the popup or manage up to 20 exact origins in Settings. Exclusions stop playback changes, hotkeys and automation, and sync with preferences.
- Page hotkeys default to Alt+[ / Alt+] for speed and Alt+\ to reset. Customise key or physical-code bindings, or disable them individually in Settings. Editable fields, composition, AltGraph, Ctrl and Meta combinations are ignored.
- Browser extension commands are independent of page hotkeys and use the browser's extension shortcut settings. The popup Hotkeys switch affects page shortcuts only.
- Platform coverage:
  - Full adapter detection and speed controls on Netflix, Prime Video/Amazon, Disney+, HBO Max/Max, Hulu, Apple TV+, Peacock, Paramount+, YouTube, Crunchyroll, Tubi, The Roku Channel, Pluto TV, and local Jellyfin.
  - Jellyfin is detected by app signals on localhost or 127.0.0.1 `/web/` or `/jellyfin/` routes.
  - On other sites, use **Enable on this site** in the popup. Once access is granted, WatchDash controls an HTML5 video there. Its skip buttons remain limited to known platform adapters. Remote Jellyfin pages use their adapter when the app shell is detected.
- Platform-specific popup controls:
  - YouTube exposes quality, ad skip, and ad speed controls.
  - Other services only show the automation toggles their adapter can use.
- YouTube-specific controls:
  - Apply the quality target to YouTube's player when available.
  - Temporarily speed up ads to 16x, then restore the pre-ad playback speed when the ad ends or is skipped.
  - Auto-click YouTube's current skip-ad controls when they appear.
  - Jump the ad video near its end when YouTube is in ad mode but no visible skip-ad control is exposed.
  - Use YouTube's current next-video, autonav endscreen, and Play Now controls for auto-next.
- Per-action delay and cooldown controls in Settings. Blank cooldowns preserve adapter defaults, then use the global click cooldown. Delay waits for the same eligible control to remain present.
- Button automation where the platform exposes accessible player controls:
  - Skip intro.
  - Skip recap.
  - Skip credits.
  - Play next episode/video after the current video ends, with Netflix end-card next buttons handled near the end of playback.
  - Continue playing.
- Playback diagnostics:
  - Active platform.
  - Current rate.
  - Decoded video resolution when the browser exposes it.
  - Dropped frame counter when available.
- Local quality guidance lists browser/OS hints, codec support and Encrypted Media API availability, with service-specific checks. These hints do not certify DRM, HDCP or subscription eligibility. No licence probes or telemetry are used.
- Quality target slider for diagnostics. It compares the decoded resolution with your target, but it does not force account, browser, or DRM quality.
- Netflix playback settings shortcut when the active platform exposes a settings URL.

## Platform Priority

The first platform wave follows U.S. streaming engagement and TV viewing data, plus local Jellyfin as a self-hosted target. The sources and reasoning are in [docs/research.md](docs/research.md#market-notes).

## Load Unpacked

1. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions`.
2. Enable Developer mode.
3. Choose Load unpacked.
4. Select the cloned repository folder.

## Validate

```sh
npm run check
```

This runs manifest validation, the file size check, the unit, telemetry and UI storage-recovery suites, then `scripts/test-browser.js`, which runs the automation helpers in headless Chromium against real HTML. CI runs the same command on pushes and pull requests to `main`. No build step is required. The files in this directory are the extension, and nothing in `node_modules` ships with it.

Run `npm install` once after cloning, then `npx playwright-core install chromium-headless-shell` for the browser suite. `npm install` also points Git at `.githooks/`, whose pre-commit hook blocks staged files over 5,000 tokens (bytes / 4). Lockfiles, binaries, generated and vendored files are skipped. Files that were already over the limit are listed in `scripts/token-size-baseline.json` and may only shrink. After shrinking one, run `node scripts/check-token-size.js --shrink` and commit the baseline.

## Privacy and Permissions

WatchDash has no application server and does not send browsing history, video metadata, playback status, or settings to one. Settings use the browser's sync storage, which may sync them through the browser provider when sync is enabled. Anonymous screen counts and fixed error categories are off by default. Collection requires explicit owner configuration in `src/shared/telemetry-config.js`, permission for that host and a local user opt-in in Settings. GPC and Do Not Track disable collection. No collector endpoint or extra permission is shipped.

The self-hosted contract accepts only version, app, kind, name, surface and route. The client allows popup/settings categories, caps events at 20 per minute and 200 per page lifetime, sends one request at a time, times out after two seconds and never retries. It stores only the opt-in boolean, with no IDs, raw error messages or retry queue. The collector must aggregate counts by day, discard request metadata, expire counts after 30 days and errors after 14 days. Deployment and host permission changes require separate approval.

Manifest permissions are limited to:

- `activeTab` and `scripting`, so the popup can activate controls for the current tab when supported.
- `storage`, so presets, automation toggles, and quality targets can persist in browser extension sync storage.
- Listed streaming host permissions, so content scripts can run only on supported player sites by default.
- Optional `http://*/*` and `https://*/*` host access, requested for the current site only when you choose **Enable on this site**.

Custom site access can be reviewed and removed in Settings. Removal unregisters future injections and revokes the optional origin permission. Reload existing tabs to stop already injected scripts. Built-in streaming access remains managed by the browser.

## Quality Approach

The first implementation does not copy or patch Netflix player internals. Higher quality playback is started as diagnostics, a target slider, and account/browser guidance because current high-quality forcing techniques are brittle, browser/DRM dependent, and often rely on patched proprietary player bundles.

See [docs/research.md](docs/research.md) for market notes, licensing notes, and the quality roadmap.

## Code Shape

- `manifest.json` owns the ordered content-script bundle. Optional-site activation reuses that same bundle.
- `src/shared/defaults.js` owns default setting values.
- `src/shared/settings.js` owns setting normalisation, migration, numeric clamping, hotkey matching and quality target formatting.
- `src/shared/quality.js` builds the local browser, codec and Encrypted Media API guidance for the quality panel.
- `src/shared/site-access.js` lists and removes custom site grants and their script registrations.
- `src/shared/telemetry.js` and `src/shared/telemetry-config.js` hold the default-disabled anonymous counts client and its owner configuration.
- `src/shared/ui.css` holds the colour, type and spacing tokens and shared controls for the popup and Settings.
- `src/content/adapter-common.js` owns shared action factories and selectors.
- `src/content/adapter-detection.js` owns app and path detection.
- `src/content/adapters/` holds per-platform action selectors: `netflix.js`, `streaming.js` for Prime Video, Disney+ and Apple TV+, `youtube.js` and `jellyfin.js`. The remaining services use the common actions from `adapter-common.js`.
- `src/content/platforms.js` is the platform registry that combines hosts, detectors, adapter actions and capabilities.
- `src/content/media.js` owns active video selection and playback-quality reads.
- `src/content/automation.js` owns action target lookup, visibility checks and click dispatch.
- `src/content/playback-mode.js` is the playback mode table. It decides when a YouTube ad may run at ad speed, and when that speed has to be put back.
- `src/content/speed-toast.js` holds the on-page speed toast stylesheet.
- `src/content/watch-dash.js` owns the generic runtime loop: platform detection, speed policy, automation orchestration, status and hotkeys.
- `src/content/youtube-controller.js` owns YouTube-specific content-script behaviour such as ad detection and quality bridge messaging.
- `src/content/youtube-bridge.js` runs in the page context so it can call YouTube's player quality APIs.
- `src/popup/` is the toolbar popup, including **Enable on this site**. `src/options/` is the Settings page.
- `src/background/service-worker.js` migrates stored settings on install or update and forwards extension commands to the active tab.
- `scripts/` holds the manifest validator, the file size check behind the pre-commit hook and the test suites run by `npm run check`. `test-browser.js` is the only one that needs a dev dependency, `playwright-core`.

## Idea Credits

This is a clean-room MIT extension, but the product shape is informed by existing tools such as Multi Skipper, Video Speed Controller and NflxIntroSkip. The full list, with licence notes, is in [docs/research.md](docs/research.md#idea-credits).
