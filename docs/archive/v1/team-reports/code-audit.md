# WatchDash Code Audit

Auditor: code audit team lead
Date: 2026-08-22
Scope: README.md, manifest.json, all src/ JS, src/popup HTML/CSS bindings, scripts/*.js

## Method

Read README architecture map, then every source file end to end. Each finding below was re-verified against the surrounding code before inclusion. Severity reflects user-visible impact or resource cost; "low" items are hardening notes, not style nits. No speculation: where a claim depends on live-site DOM (YouTube internals), it is explicitly framed as a risk with its assumption named.

## Findings summary

| # | Sev | Location | Issue |
|---|-----|----------|-------|
| H1 | high | src/content/watch-dash.js:135-161 | Disabling extension mid-ad leaves video stuck at ad speed (16x) |
| H2 | high | src/content/watch-dash.js:328-356 | nextEpisode automation has no paused guard; clicks Next while user-paused near end |
| H3 | high | src/content/watch-dash.js:264-304, 558-570 | Automation DOM scans run before surface gating; full selector battery every tick on non-watch pages of every supported site |
| M1 | med | src/content/youtube-controller.js:25-45 | isAdShowing OR-composes 7 element heuristics; one stale visible ad-ish element flips global ad state |
| M2 | med | src/content/youtube-controller.js:131-152 | Bridge injected via script tag subject to page CSP; onerror retry loop re-injects forever if blocked; feature silently dead |
| M3 | med | src/content/platforms.js:46-88 + src/content/watch-dash.js:49-50 | Jellyfin detector (up to 6 document-wide queries) and Prime detector run eagerly per tick on non-matching hosts (amazon.com shopping pages, generic optional sites) |
| M4 | med | src/content/watch-dash.js:571-601 + 385-400 | MutationObserver watches style/class attributes subtree on potentially huge roots; root churn via closest() fallback chain |
| L1 | low | src/content/youtube-controller.js:154-181 | 1.5s request timeout starts at enqueue time; queued bridge commands can expire during first script load |
| L2 | low | src/content/youtube-controller.js:140, 225-242 | Bridge token exposed in DOM dataset and postMessage payloads; page scripts can forge responses / spam set-quality |
| L3 | low | src/content/media.js:27-41 | Active-video scoring lets any playing video (tiny preview) outrank large paused main video |
| L4 | low | src/popup/popup.js:24 + src/content/watch-dash.js:630-634 | Popup get-status handler calls tick() directly, bypassing scheduleTick coalescing; doubles automation cadence while popup open |
| L5 | low | src/content/watch-dash.js:474-504 | Hotkeys intercept plain `-` `=` `\` globally (capture, preventDefault) whenever platform detected, including amazon.com shopping pages |
| L6 | low | src/shared/settings.js:19 | Boolean(value) coercion turns truthy strings ("false") into true |
| L7 | low | src/content/watch-dash.js:636-644 | Malformed set-settings message silently resets tab-local settings to defaults until next storage read |
| L8 | low | manifest.json:71-119 vs platforms.js:550-554 | "/embed/" watchUrlPattern implies embedded-player support but content_scripts lacks all_frames and embed origins |
| L9 | low | src/content/youtube-controller.js:47-87 + watch-dash.js:307-317 | Non-skippable ads trigger a seek-to-end retry war (~1 seek/s for the whole ad duration) |
| L10 | low | src/content/platforms.js:238-251 | commonActions array/object instances shared by identity across ~9 platforms; not frozen |

## Detailed findings

### H1 — Stuck 16x playback when extension disabled mid-ad
File: `src/content/watch-dash.js:135-161`

`applySpeed()` begins with:

```js
if (!settings.enabled || !currentPlatform) {
  return;
}
```

The ad-speed restore block (`if (adSpeedWasActive) { restoreAdPlaybackRates(videos); ... }`, lines 150-154) sits after that guard. Sequence: ad starts, ad speed applied (both `playbackRate` and `defaultPlaybackRate` set to 16x per `applyPlaybackRate`, lines 211-229), user toggles `enabled` off (popup checkbox or storage change from another tab), ad ends. Every subsequent tick early-returns at line 136, so the restore never runs and the content video keeps playing at 16x with no indication. Because `defaultPlaybackRate` was also mutated, the rate persists across YouTube's element reuse. Self-heals only when the user re-enables (restore then runs) or navigates.

Note the contrast: disabling only `youtubeAdSpeedup` mid-ad restores correctly (the check at line 143 fails and flow reaches the restore block). Only the master-disable path is broken.

Fix sketch: move the restore/adSpeedWasActive reset above the enabled guard, or explicitly call `restoreAdPlaybackRates` in the enabled true->false transition inside `applySettings()` and the `storage.onChanged` listener.

### H2 — Auto-next clicks while the user has deliberately paused near the end
File: `src/content/watch-dash.js:328-356`

`shouldRunAction()` for `nextEpisode` checks: playback surface, finite positive duration, `video.ended -> true`, else `progress >= minProgressBeforeEnded && remainingSeconds <= maxRemainingSecondsBeforeEnded`. There is no `video.paused` check anywhere in this path.

With defaults (`autoNextEpisode: true`) and YouTube thresholds (`minProgressBeforeEnded: 0.985`, `maxRemainingSecondsBeforeEnded: 8`, platforms.js:365-366), pausing anywhere in roughly the last 1.5 percent of a video while any next control is visible (`#movie_player .ytp-next-button` lives in the always-rendered control bar, platforms.js:373) causes a click within one tick (~<= 1 s). Netflix is worse: `0.95 / 180 s` (platforms.js:307-308) means pausing during credits clicks the seamless next-episode button up to three minutes before the episode ends. This defeats explicit user intent (pausing specifically to prevent autoplay).

Fix sketch: in the non-ended branch require `!video.paused` (keep the `ended` branch as-is). Optionally also gate on `!video.seeking`.

### H3 — Automation scans execute before surface gating (continuous idle scanning)
File: `src/content/watch-dash.js:264-304` (scan at 276, gate at 295), driven by `tick()` at 558-570

In `runAutomation()`, `automation.findActionTarget(...)` executes the full selector battery for each enabled action whose cooldown window has passed — and cooldowns are only ever written after a successful click (lines 286, 299), so never-clicked actions are eligible on every single tick. The semantic gating (`shouldRunAction` -> `isPlaybackSurface(video)` -> path pattern match) happens afterwards at lines 295-297.

Consequence: on netflix.com/browse, youtube.com home, hulu.com landing pages, max.com marketing pages (HBO Max platform has no detector, so any max.com page counts as the platform), etc., the extension runs ~10-20 attribute-heavy querySelectorAll calls per enabled action across `[textRoot, document]` roots every tick, forever. Tick cadence is 1 Hz baseline (`window.setInterval(scheduleRecoveryTick, 1000)`, line 670) plus mutation-driven ticks up to ~4 Hz (observer + 250 ms debounce). On top of selector scans, text fallback scans every clickable element in scope once per 2500 ms (lines 21, 255-259). This is continuous avoidable CPU/battery drain on every supported site including pages where no automation can ever legally fire.

Fix sketch: hoist the surface check out of the per-action loop — compute `isPlaybackSurface(activeVideo) && isMeaningfulAutomationVideo(activeVideo)` once at the top of `runAutomation()` and return early when false; keep per-action gating for action-specific conditions. Additionally, consider recording a miss-cooldown (e.g. one scan attempt per N seconds per action id) instead of cooling down only on click.

### M1 — Ad detection OR-composition can flip global ad state on content playback
File: `src/content/youtube-controller.js:25-45`

`isAdShowing()` returns true if either (a) `.ad-showing` / `.ad-interrupting` class is present, or (b) ANY of seven ad-related elements passes `isVisibleElement()` (rect > 0, display/visibility ok, opacity > 0.01). Group (b) includes `.ytp-ad-preview-container` and `.ytp-ad-player-overlay`.

Risk: these heuristics assume those elements are visible only while an ad plays. If any of them stays visible during content (e.g., preview container shown while hovering the timeline's ad-segment markers), `shouldUseYouTubeAdSpeed()` (watch-dash.js:163-169) returns true and `applySpeed()` slaps 16x onto the content video and sets `adSpeedWasActive`. The state corrects itself on a later tick when the element hides, but the user sees unexplained speed bursts and the popup reports "Ad" incorrectly. This finding depends on current YouTube DOM behavior which could not be verified statically; the structural weakness (single visible element overrides the authoritative class signal) stands regardless.

Also note cost: this function runs 1 querySelector + up to 7 querySelectorAll-with-checkVisibility sweeps, invoked twice-plus per tick (once from `applySpeed`, again from `shouldRunAction` for the adSkip action, plus popup status polls).

Fix sketch: treat `.ad-showing`/`.ad-interrupting` as the primary signal; use element heuristics only as secondary confirmation (e.g., require the ad module's own state via the player API if available), and memoize the result per tick instead of recomputing.

### M2 — Page-context bridge injection fights page CSP with an endless retry cycle
File: `src/content/youtube-controller.js:131-152`

The bridge is injected as `<script src="chrome-extension://.../youtube-bridge.js">` into youtube.com. Script elements inserted into the page are subject to the page's CSP `script-src`; chrome-extension: sources are not generally allowed unless the policy permits them (MV3 guidance is to register MAIN-world scripts instead of DOM injection). If YouTube's CSP blocks the load: `onerror` resets `bridgeInjected = false` (line 147), and the next `sendBridgeCommand()` re-injects. Since `applyQualityTarget()` retries at most every 5 s (throttle at lines 107-115), a blocked environment yields an inject/remove cycle roughly every 5 s for the life of the tab, with quality controls permanently and silently dead ("Quality: pending" then timeout messages).

If injection currently works on youtube.com, the code still carries this fragility for any future CSP tightening.

Fix sketch: declare `youtube-bridge.js` in the manifest content_scripts with `"world": "MAIN"` (Chrome 111+) scoped to youtube matches, dropping web_accessible_resources and the manual injection path entirely; keep the token handshake.

### M3 — Platform detectors evaluated eagerly and repeatedly on non-matching hosts
Files: `src/content/watch-dash.js:43-58`, `src/content/platforms.js:46-109`

`detectPlatform()` computes `const detectorMatches = hasDetector && runPlatformDetector(platform);` (line 50) before any host short-circuit, for every candidate until a match is found. Two detectors exist: `isPrimeVideoPage` (cheap string ops, harmless) and `isJellyfinPage` (platforms.js:46-88), which performs up to 6 document queries per call, including substring-attribute scans like `[class*='jellyfin' i]`, `link[href*='jellyfin' i]`, `script[src*='jellyfin' i]` over the entire document.

Jellyfin has empty hostPatterns, so it is reached on any host not matched earlier: amazon.com shopping pages (Prime's detector rejects them first), localhost/127.0.0.1 pages that are not Jellyfin, and every user-enabled generic site. There, `isJellyfinPage` runs on every tick (~1-4 Hz) indefinitely — constant full-DOM attribute-substring scans on heavy pages like Amazon search results.

Fix sketch: give Jellyfin a cheap host prefilter inside its detector (hostname endsWith localhost variants) before touching the DOM, or cache detection results keyed by pathname and invalidate on SPA navigation rather than re-scoring every tick.

### M4 — Observer watches chatty attributes over potentially huge roots
File: `src/content/watch-dash.js:571-601` and `385-400`

The observer config includes `"style"` and `"class"` in `attributeFilter` with `subtree: true`. Players mutate inline styles/classes continuously (progress bars update style per frame; hover states toggle classes), so the MutationObserver callback wakes on nearly every animation frame during playback. The callback itself is cheap (`scheduleTick` early-returns while scheduled), but combined with H3 each wake can translate into real work up to ~4x/sec.

Root selection compounds this: `getTextFallbackRoot()` falls back through `#movie_player` -> `.html5-video-player` -> `[data-uia=...]` -> `[data-testid*='player']` -> `[class*='player']` -> `main` -> `section` -> parentElement (lines 386-400). A generic `[class*='player']` or `main` hit observes a large subtree. Also, `refreshObserver()` disconnects/reconnects whenever the active video's fallback root changes (SPA navigations, ad-driven element swaps); mutations during the disconnect gap are missed and only covered by the 1 Hz recovery interval.

Fix sketch: observe the smallest stable ancestor available and skip the broad `[class*='player']`/`main` fallbacks when the video itself is present (observe `video.parentElement` directly); drop `style` from the filter if no selector depends on inline style (none currently do).

### L1 — Queued bridge commands can expire during cold load
File: `src/content/youtube-controller.js:154-181`

`sendBridgeCommand()` starts a 1500 ms rejection timer immediately, even when the message goes into `bridgeQueue` pending script load. First-ever injection on a slow connection can exceed 1.5 s; flushed commands were already rejected ("bridge-timeout"), so the first quality application fails and must wait for the next 5 s throttle window. Cleanup is otherwise correct (`rejectBridgeRequest` dequeues and clears timers). Low impact: transient "bridge unavailable" status flicker.

Fix sketch: start the timeout when the command is actually posted (`flushBridgeQueue`), not at enqueue.

### L2 — Bridge token readable by page scripts
Files: `src/content/youtube-controller.js:140, 225-242`; `src/content/youtube-bridge.js:120-147`

The shared token is placed in `script.dataset.watchDashToken` and travels in every postMessage payload in both directions. Any page script can read it and forge `{source:"watch-dash-youtube-bridge", token, id}` frames matching pending request ids, poisoning `qualityStatus`, or spam valid-looking `set-quality` requests toward the bridge (quality flapping). Impact is confined to quality status display and quality changes; origin checks (event.source === window, event.origin) do pass for same-page scripts. Low severity given the threat model (the page is youtube.com or a site the user opted into), worth noting since README leans on privacy posture.

Fix sketch: generate a per-request secret kept only in closure scope and echoed back, or move the handshake into the MAIN-world script registration (M2 fix removes dataset exposure).

### L3 — Active-video selection dominated by any playing video
File: `src/content/media.js:27-41`

Score adds +1e9 for `!paused`, dwarfing area. A small autoplaying preview clip anywhere in the document outranks a large paused main player. Speed would be applied to the preview instead of the user's paused video, and diagnostics would report the preview's resolution. Reachable mainly when the user pauses and some background/hover preview autoplays on watch pages; rare today, cheap to harden.

Fix sketch: add a minimum-size multiplier or visibility check into the score (e.g., require rect >= 200x112 for the playing bonus), or prefer the video inside the platform's player container when present.

### L4 — Popup status polls bypass tick coalescing
Files: `src/popup/popup.js:24, 243-245`; `src/content/watch-dash.js:630-634`

While the popup is open it sends `watch-dash:get-status` every second; the handler calls `tick()` synchronously rather than `scheduleTick()`, interleaving extra full platform-detect/video-scan/automation passes with the scheduled ones. Doubling of automation cadence is bounded (popup lifetime) but free to avoid.

Fix sketch: replace `tick()` in the get-status branch with a synchronous status refresh that does not run automation (split status computation from side-effectful tick).

### L5 — In-page hotkeys fire on all matched hosts, intercepting plain keys
File: `src/content/watch-dash.js:474-504`

`handleHotkey` requires only `currentPlatform` truthy — on amazon.com shopping pages the Prime Video platform object exists regardless of path (host-only match plus detector false means... actually detectPlatform returns null there because hostMatches && detectorMatches; however max.com/hulu.com/etc. have no detector, so their platform objects exist on marketing/login pages too). Wherever a platform is detected and `enabled` defaults true, capture-phase keydown handlers preventDefault `-`, `=`, `+`, `[`, `]`, `\`. Sites using those keys for their own shortcuts (some players map -/= to volume) lose them. Editable targets are correctly excluded (lines 717-732).

Fix sketch: additionally require `isPlaybackSurface(activeVideo)` before handling, mirroring the automation gating.

### L6 — Boolean settings accept truthy garbage
File: `src/shared/settings.js:19`

`typeof defaultValue === "boolean" ? Boolean(value) : value` maps the string `"false"` to true. Current write paths (popup checkboxes, content normalization round-trip) always produce real booleans, so this is latent, but normalize() is the single trust boundary for storage and messages; strict parsing (`value === true || value === "true"`) would be safer for future import features.

### L7 — Malformed set-settings silently resets local settings view
File: `src/content/watch-dash.js:636-644`

`applySettings(message.settings)` normalizes undefined/null input to full defaults (settings.js:12-14), so a malformed message resets the tab-local settings until the next sync read. Also, `Number(message.settings.targetSpeed)` with a settings object lacking targetSpeed produces NaN, showing a spurious "1.00x" toast (line 637-639). Not reachable from the shipped popup; hardening note for the message API.

### L8 — Embedded players implied but never instrumented
Files: `manifest.json:71-119`; `src/content/platforms.js:550-554`

YouTube `watchUrlPatterns` includes `/embed/`, but content_scripts lack `"all_frames": true` and embed origins on third-party sites are not matched. Top-level youtube.com/embed pages work; actual iframe embeds never get the bundle. Either implement frame support or drop the pattern to avoid implying coverage.

### L9 — Seek war against non-skippable ads
Files: `src/content/youtube-controller.js:47-87`; `src/content/watch-dash.js:307-317`

When no skip button exists, the adSkip fallback seeks to `duration - 0.25s` on each eligible tick (900 ms cooldown). For server-stitched ads that ignore client seeks, this repeats for the ad's full duration (30-90 s), dispatching synthetic seeking/timeupdate events each round and updating `lastAction` to "Jump ad" continuously. Bounded and intentional per README, but worth capping (e.g., stop after N failed attempts per video key).

### L10 — Shared mutable action instances across platforms
File: `src/content/platforms.js:238-251`

`commonActions` (and `withTestIdSelectors` outputs for Prime/Disney) are the identical array/object instances reused by ~9 platform configs; nothing deep-freezes them. No mutator exists in the repo today, but a future adapter tweak (e.g., pushing a selector onto `action.selectors`) would leak across platforms. Freeze actions arrays or clone per platform.

## Privacy / security review vs README claims

Passes. Verified across all files:

- No network APIs anywhere: zero `fetch`/`XMLHttpRequest`/WebSocket/beacon usage in src/. All communication is chrome.runtime messaging, chrome.storage.sync, and same-origin postMessage between content script and injected bridge.
- `chrome.storage.sync` stores only normalized settings (settings.js:78-83 whitelists known keys, strips unknown).
- Content-script message listener validates `sender.id === chrome.runtime.id` (watch-dash.js:734-736); popup uses standard extension-context APIs.
- `web_accessible_resources` exposes only youtube-bridge.js and only to youtube.com/youtu.be (manifest.json:121-131); validate-extension.js actively forbids `*://*/*` exposure.
- Optional broad host access (`http://*/*`, `https://*/*`) is requested only via an explicit popup button (popup.js:358-386) and registered per-origin with `persistAcrossSessions`; consistent with README.
- Residual risks: L2 (token spoofability, cosmetic impact) and M2 (silent feature loss under CSP), neither exfiltrating data.

## Positive observations (brief)

- Observer scheduling coalesces mutations behind a single trailing timer; recovery interval guards disconnect gaps.
- Bridge request lifecycle is careful: timeouts cleared on both success and rejection, queue trimmed with rejection callbacks, responses sanitized (string length caps, array caps).
- Settings normalization is a proper whitelist with clamping and inverted-range repair; validate-extension.js enforces registry/manifest parity and syntax-checks all sources.
- Unit tests cover the trickier behaviors (fallback gating, cache dedupe, patched-DOM resilience, bridge origin checks, scheduler coalescing).

## Verification notes

H1, H2, H3, M3, M4, L1-L10 verified purely from source (control flow traced end to end). M1 and M2 depend on live YouTube DOM/CSP behavior; they are stated as structural risks with the assumption identified rather than asserted facts.
