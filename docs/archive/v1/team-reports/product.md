# WatchDash product research report

Team: product research
Status: complete
Date: 2026-08-22

## Method

Web research across extension store listings and reviews, GitHub issues and READMEs, Reddit threads, press coverage of platform changes, and vendor ad documentation. Read-only pass over README.md, docs/research.md, and src/shared/defaults.js for the current capability baseline. Findings appended per section as they were completed.

## 1. Competitor review

Scale snapshot (Aug 2026): Enhancer for YouTube ~1M Chrome users / 4.7 stars; Video Speed Controller (igrigorik/videospeed) ~4.4k GitHub stars, MIT; Streaming Enhanced ~583 stars, single maintainer, updated Aug 2026, 4.6 stars on AMO; Multi Skipper ~10k users but only 3.7-3.8 stars; Super Netflix abandoned since Sept 2023 with its quality feature dead; Netflix Speeder clones are tiny (hundreds of users).

**Video Speed Controller (VSC).** The benchmark for the speed half of WatchDash. Users get per-site speed rules, per-site disable, remember-speed across sessions and tabs, a "speed fightback" that re-applies the chosen rate when a player resets it, a draggable overlay badge, fully remappable shortcuts with modifier combos, multiple preferred-speed toggle keys, and custom controller CSS. That feature list is effectively a public spec of what power users expect from any speed tool. WatchDash has presets and fixed hotkeys but no fightback, no per-site rules UI, no overlay customization, no shortcut remapping.

**Streaming enhanced (Dreamlinerm).** The closest overall competitor: skip ads/intros/recaps/credits plus speed control (s/d keys), fullscreen-on-play, double-click fullscreen, scroll volume, TMDB ratings, profile auto-select on Netflix, "Are you still watching?" removal, Prime Video promo-ad skipping and Xray hiding, Crunchyroll calendar filters. Its own README admits "at any time the websites can update their UI, which may break various features" and that a single developer cannot fix issues immediately. Third-party review summaries report inconsistent Netflix ad skipping, unstable Prime Video support, regressions after updates, and requests for broader platform coverage and backup/sync. Its settings page opens on install, which sets an expectation WatchDash currently misses. Version history is a wall of selector repairs (Disney skip-credits button changed, Disney player redesign killed all video functions, Crunchyroll rewind fixes), confirming selectors rot monthly, not yearly.

**Multi Skipper [QVI].** Featured on the Chrome Web Store with 10k users, but 3.7-3.8 stars. Detects and clicks skip buttons for ads/intros/recaps/next/continue-watching across Adult Swim, Prime, Crunchyroll, Disney+, Hulu, Max, Netflix, Paramount+, Peacock, Pluto, Tubi. All toggles default on; config lives in the extensions-page popup. TechHive found it accelerates through commercial breaks rather than blocking, with stutters and ad flashes. Two telling complaints: intro skipping failed on Paramount+ for one show while "peacock tv skipper works flawlessly" (per-platform reliability is visibly uneven), and "does nothing for Philo (as advertised)". It is English-only tested and warns it may fail in other languages. Critically, it belongs to the "Quality Viewership Initiative" and discloses collection of PII, auth info, location, user activity, and website content for "anonymous viewing insights". A telemetry-free alternative is a genuine selling point against this whole family (dogooodapp's per-platform skippers total hundreds of thousands of installs).

**Netflix Speeder family.** Simple popups offering 0.25x-16x with step controls. Loved for being small and focused. Complaints cluster around rate resetting when Netflix's player loads a new episode or ad, and around clones of dubious quality (one Edge listing is an unrelated rebrand; Softonic lists another with ad-gated downloads). The lesson: users want speed memory that survives episode transitions, which VSC calls remember-speed/fightback.

**Super Netflix.** Historically popular (speed, custom subtitles upload, spoiler blur, brightness modes, server switch). Now effectively dead: last update Sept 2023, and its headline streaming-quality/bitrate feature is documented as disabled. Shows the graveyard risk of features that patch player internals rather than using public surfaces.

**Enhancer for YouTube.** 1M users, 4.7 stars, actively maintained (July 2026). Users love: default playback speed auto-applied per video start, fine-grained speed override beyond YouTube's presets, mouse-wheel speed/volume, volume boost, quality auto-selection, cinema mode, 50+ dark themes, customizable shortcuts. Recurring complaints map directly onto roadmap items: backup/import breaking ("says the json is outdated"), temporary full breakage when YouTube ships layout changes, and feature drift (Shorts blocking failing for a month). It proves there is a large audience for deep options pages and settings export if they are kept reliable.


## 2. User pain points mined from issues and forums

**Skip-intro reliability.** The dominant complaint class. Multi Skipper reviews show per-title failures ("neither multi skipper nor streaming skipper is stopping the intro in paramount plus for season 2 of 1923") while the same extension works "flawlessly" on Peacock. Netflix itself only exposes the skip-intro button on some titles, so button-clicking automations silently no-op; users on r/netflix and Quora fall back to manual 30-45s fast-forwards. Every competitor's README carries a "websites can update their UI at any time" disclaimer, and Streaming Enhanced's changelog is mostly selector repair (Disney changed its skip-credits button; a Disney player redesign killed all video functions). Implication: WatchDash needs a fallback ladder (button click, then timed seek past intro markers) plus fast selector-pack updates without full releases.

**Language dependence.** Multi Skipper and the QVI family state they were tested in English only and may fail otherwise; auto-skip-for-netflix-and-prime crowdsources translations of the literal word "Skip" per language. Text-matching selectors are fragile across locales. Aria-label or DOM-structure matching beats label text.

**Ad-speed automation demand.** Prime Video's ad rollout produced sustained outrage: unskippable three-minute pods, ads inserted mid-dialogue, six breaks an hour reported by Express readers, and Business Standard covering subscriber backlash through Nov 2025. Because Prime pods have no skip button, rate speedup (the YouTube trick WatchDash already ships) is the only browser-side lever, and nobody applies it well outside YouTube. TechHive notes Multi Skipper "accelerates through" breaks with visible stutter and ad flashes, which users tolerate but dislike. A clean mute-plus-16x-with-restore behavior would be best in class.

**Pause ads are a new annoyance surface.** Amazon launched interactive pause ads on Prime Video (Sept 2025), following Max (2022), Hulu (2019), and YouTube (confirmed 2024). Reddit reactions were hostile ("Sometimes I pause so I can read something on screen"). No mainstream skipper handles pause-ad overlays; hiding them is a differentiator, though it must not fight legitimate player UI.

**Per-site enable/disable.** Users routinely want tools off on some sites (VSC ships per-site rules and blacklist as first-class features; its docs and DeepWiki summary both lead with it). WatchDash has optional-site activation but no runtime per-site toggle surface beyond popup controls.

**Hotkey conflicts.** VSC issue #1335 documents AltGr sending Ctrl+Alt on European layouts colliding with recorded shortcuts, and macOS intercepting Cmd combos. Issue #1385-era complaints plus #1387 (Nov 2025) document site scripts (bilibili) overriding extension keys, the reverse direction of the same war. Players also eat plain letters (Netflix search fields), so extensions must ignore keystrokes while typing. The market answer is remappable shortcuts with modifier support and input-field detection; WatchDash currently has fixed keys (+/-/\ and Alt+brackets) with no remap UI.


## 3. Gap analysis vs WatchDash today

WatchDash ships global settings only (one `defaultSettings` blob in src/shared/defaults.js): a single target speed, global automation toggles, fixed hotkeys, and no options page, stats, export, or per-site memory. Against the competitor set, six gaps stand out.

1. **Per-platform speed memory and fightback.** VSC treats remember-speed and re-applying speed against player resets as core features because players reset rates on episode transitions and ad insertions. Netflix Speeder complaints are mostly "my rate got reset". WatchDash sets the rate once; nothing restores it when a platform fights back.
2. **Options page.** Every serious competitor (Streaming Enhanced, Multi Skipper, Enhancer for YouTube, VSC) opens or links a full settings surface, and Streaming Enhanced opens its settings automatically on install. WatchDash exposes toggles only through the small popup, which limits discoverability of what the extension can do.
3. **Hotkey customization UI.** WatchDash hardcodes +/-/\\ and Alt-brackets. VSC offers remappable keys with modifier combos plus warnings for AltGr/European layouts and input-field guards. Site scripts also override extension keys (videospeed issue 1387), so both collision directions matter.
4. **Settings export/import and sync.** Enhancer for YouTube ships JSON backup (and gets 1-star reviews when import breaks). Chrome-stats' summary of Streaming Enhanced feedback lists backup/sync among the most requested features. WatchDash stores everything locally with no export path.
5. **Time-saved statistics.** Nobody does this cleanly. The QVI family instead collects PII, location, and activity data for "viewership insights". Local-only counters (skips performed, seconds saved) would give WatchDash a shareable privacy story competitors cannot copy without abandoning their data collection.
6. **Subtitle-aware skipping and seek fallbacks.** All click-based skippers fail on titles where platforms never render a button (documented on Paramount+ and Netflix titles). Reading text-track cues to time a seek past an intro exists in no mainstream competitor; it converts reliability from "depends on the button" to "always works".

Smaller gaps: fullscreen-on-play, scroll-volume, and double-click-fullscreen are shipped defaults by Streaming Enhanced and cost little; a visible on-video status badge (speed, last action) is how VSC stays legible while working invisibly.

## 4. Streaming UI changes 2025-2026 and automation opportunities

**Netflix.** The May 2025 TV homepage redesign and the July 2026 TV player test (removing on-screen play/pause and back buttons, adding live-event prompts and chapters) show the player chrome is actively churning; web UI followed with menu items moving to the top and sort filters removed in May 2026. The ad tier reached a claimed 250M monthly viewers at the May 2026 upfront, expands to 15 more countries in 2027, and carries non-skippable pods, binge ads (watch ads up front for an ad-free next episode), AI pause ads in all ad markets during 2026, and interactive mid-roll overlays. Netflix also blocks its own browser speed control on the ad plan, so extension-side rate control is the only web option there. One GitHub issue (Mar 2026) documents Netflix setting `disablePictureInPicture` on its video element, a sign platforms will keep adding hostile attributes that extensions must detect and work around. Opportunity: ad-pod mute-and-speed-up plus pause-overlay suppression on the ad tier, where WatchDash's YouTube playbook transfers directly.

**Prime Video.** Ads became default for members through 2024-2025 rollouts (India June 17, 2025), producing sustained press coverage of three-minute unskippable pods inserted mid-dialogue and reports of six breaks an hour. Interactive pause ads launched Sept 30, 2025. Because pods expose no skip button, rate speedup is the only browser lever, and current tools either stutter through breaks (Multi Skipper) or ignore Prime entirely outside promo skipping. Largest opportunity in the category.

**Disney+/Hulu.** Disney+ shipped a redesigned TV interface in Oct 2025 (top navigation bar, For You tab, Hulu slots) ahead of a fully unified app targeted for late 2026; reporting describes Project Gemini decommissioning the Hulu tech stack, and Hulu replaced Star internationally on Oct 8, 2025. Expect Hulu's web player to converge on Disney+'s within a release cycle or two. Practical move: build the Disney+ adapter as the canonical one, keep Hulu thin, and watch for the switchover rather than maintaining two full adapters.

**HBO Max.** Its help pages confirm Basic-with-Ads streams cannot be skipped or fast-forwarded by the player, ad breaks appear on the progress bar, and Skip Intro/Recap buttons vanish after 10 seconds. The announced Paramount Skydance combination (single combined app after a Q3 2026 corporate close) is the single largest structural break on the board: two adapters will eventually become one new one.

**YouTube.** April 2026 brought VRC Non-Skip ads to general availability in Google Ads/DV360, 30-second unskippable TV spots, reports of 90-second TV ads (officially called a bug), and test layouts where the ad card physically covers the Skip button until flicked away or rotated to landscape. Anti-adblock pressure keeps rising, which favors WatchDash's skip-don't-block posture. The existing `#movie_player` bridge remains the right foundation, but skip-button lookup must tolerate covered, relocated, or delayed controls.

**FAST services (Tubi, Roku Channel, Pluto) and Crunchyroll.** The QVI ecosystem maintains dedicated Tubi, Roku, and Pluto skippers with decent ratings, proving demand; Pluto skipping was described as flawless in reviews while Paramount+ title-level failures show uneven button exposure. Streaming Enhanced's recent Crunchyroll fixes (rewind button, skip-after-credits going straight to next episode) indicate Crunchyroll churned its player controls twice within a year.


## 5. Top 10 prioritized feature opportunities

Ranked by impact-to-effort. Impact evidence comes from section 2; effort is judged against the current zero-dependency code shape.

**1. Speed fightback and per-platform speed memory (high impact, low-medium effort).** Players reset playback rates on episode transitions, ad insertions, and quality switches, and "my speed reset" is the most repeated complaint across Netflix Speeder clones and VSC issues. A per-host stored rate plus a periodic or event-driven reapply (VSC calls it fightback) turns WatchDash from a set-once control into a durable preference. The runtime loop already polls video state, so this is mostly storage keys per host and one comparison branch.

**2. Ad-pod mute-and-speed-up beyond YouTube (very high impact, medium-high effort).** Prime Video serves unskippable multi-minute pods with no button to click, HBO Max blocks seeking over ads, and Netflix's ad tier disables its own native speed control on web. All three are detectable from the progress bar markings, ad-break overlays, and player state. Porting the proven YouTube 16x-and-restore behavior to these platforms attacks the loudest user anger in streaming today, and no competitor does it cleanly; Multi Skipper merely accelerates with visible stutter.

**3. Selector resilience pack: aria-label matching, selector packs, timed-seek fallback (high impact, medium effort).** Every competitor loses users to UI churn, and title-level failures on Paramount+ and Netflix show button-only strategies silently no-op. Match buttons by accessible name and DOM structure rather than English text, isolate selectors into data packs that can ship in patch releases, and when no button appears within a window, fall back to a seek past the intro using text-track cues or configurable time offsets. Reliability is the market's weakest point and the cheapest reputation win.

**4. Options page with per-site toggles and defaults management (high impact, medium effort).** Competitors open settings on install because popup-only configuration hides capabilities. A static options page listing each supported platform, its toggles, skip delays, and cooldowns reuses existing storage normalization with no new permissions.

**5. Hotkey remapping UI with input-field guard (medium-high impact, medium effort).** Fixed keys collide with player shortcuts and typing fields; VSC built an entire shortcut recorder because of it, including AltGr warnings for European layouts and handling of site scripts that override extension keys (videospeed issue 1387). Remappable bindings with a capture UI plus suppression while focus sits in inputs removes a whole complaint class before it starts.

**6. Local time-saved statistics (medium impact, low effort).** Count skips performed and seconds saved per platform, stored locally, shown in the popup. It costs almost nothing against the existing automation click path, gives users a reason to keep the extension installed, and directly weaponizes WatchDash's telemetry-free stance against the QVI family, whose store listings disclose collection of PII, location, and activity data.

**7. Settings export/import JSON (low-medium impact, low effort).** Users of Enhancer for YouTube rely on backup files and punish breakage; Streaming Enhanced users request backup/sync openly. A plain JSON export/import of normalized settings provides parity and device migration without any server component.

**8. Player QoL pack: fullscreen-on-play, scroll volume, double-click fullscreen (medium impact, low effort).** Streaming Enhanced ships these as always-on defaults and they appear in nearly every positive review of it. They are generic media-element behaviors already owned by the shared helpers, not platform adapters.

**9. Subtitle-aware skipping via text tracks (medium-high impact, high effort).** Reading WebVTT cues to recognize intro music boundaries or recap dialogue would let WatchDash skip titles where platforms never render a button, which is exactly where every competitor fails today. Harder to build and tune, but it is genuine differentiation nobody else ships.

**10. Pause-ad overlay suppression (medium impact, low-medium effort).** Prime Video launched interactive pause ads in Sept 2025, Netflix rolls AI pause ads through all ad markets in 2026, and Reddit reactions were hostile. Detecting and dismissing pause-state ad overlays is a small adapter addition with a clear story, as long as dismissal never fights legitimate player controls.

## 6. Selector / automation risk list per platform

- **Netflix:** highest ongoing churn. Web nav moved and sort filters removed (May 2026), TV homepage redesigned May 2025, TV player test July 2026 removes on-screen play/pause and back buttons. Ad tier growth adds new surfaces: binge ads, AI pause ads during 2026, interactive mid-roll overlays. Platforms are adding hostile attributes (`disablePictureInPicture` observed March 2026). End-card next-button variants keep multiplying.
- **Prime Video:** unskippable pods with no skip element mean click-based automation has nothing to target; rate-based handling must detect ad breaks from progress markers. Pause ads since Sept 2025. Xray overlay, promo tiles, and self-promo pre-roll ads change often. Highest opportunity, highest maintenance.
- **Disney+:** Oct 2025 TV interface redesign with top navigation and Hulu slots; unified Disney+/Hulu app targeted late 2026 will migrate players. Skip credits button changed once already (Streaming Enhanced history).
- **Hulu:** app reported in maintenance mode ahead of decommission into Disney+ ("Project Gemini"). Keep the adapter thin; expect forced migration within a release cycle.
- **HBO Max/Max:** Basic-with-Ads blocks fast-forwarding at the player level, so only rate manipulation remains viable there. Skip Intro/Recap buttons auto-hide after 10 seconds, requiring hover or re-trigger logic. Paramount Skydance combination after Q3 2026 close means a combined app launch and likely full adapter rewrite.
- **Apple TV+:** least publicly documented player; skip buttons appear inconsistently by title. Conservative detection, avoid aggressive seeks.
- **Peacock:** competitors report reliable skipping; risk mainly in continue-playing cards and ad-heavy tiers.
- **Paramount+:** documented title-level skip-button gaps (1923 season 2 failing while others work), so seek fallbacks matter more than clicks here. Merger fallout may eventually fold it into the Max app.
- **YouTube:** April 2026 tests cover the Skip button with an ad card (landscape reveals it) and extended TV ad lengths; VRC Non-Skip reached GA in DV360. Anti-adblock hostility is high; stick to clicking visible controls and rate changes via the stable `#movie_player` bridge, and tolerate delayed or relocated skip controls.
- **Crunchyroll:** two player-behavior fixes inside a year (rewind button, skip-after-credits jumping straight to next episode). Loyal niche audience rewards quick fixes.
- **Tubi / Roku Channel / Pluto:** FAST ad pods are frequent; demand is proven by dedicated skippers in the QVI family. Pluto reported flawless, Tubi solid; watch for pod structure changes tied to ad-partner rotations.
- **Jellyfin:** version-dependent DOM on self-hosted deployments; the detector-based approach stays correct, but major server releases (web client rewrites) need explicit retesting.

## 7. Sources

Competitors:

- https://github.com/igrigorik/videospeed
- https://github.com/igrigorik/videospeed/issues/1335
- https://github.com/igrigorik/videospeed/issues/1387
- https://chromewebstore.google.com/detail/video-speed-controller/nffaoalbilbmmfgbnbgppjihopabppdk
- https://deepwiki.com/igrigorik/videospeed
- https://github.com/Dreamlinerm/Netflix-Prime-Auto-Skip
- https://addons.mozilla.org/en-US/firefox/addon/netflix-prime-auto-skip/versions
- https://chrome-stats.com/d/akaimhgappllmlkadblbdknhbfghdgle
- https://gigazine.net/gsc_news/en/20250401-streaming-enhanced-netflix-prime-auto-skip
- https://www.techhive.com/article/2378550/skip-through-streaming-tv-ads-with-this-free-browser-extension.html
- https://chromewebstore.google.com/detail/multi-skipper-skip-ads-in/bimlffinhbdhgpomhngmnhidjgnfcnoc
- https://socket.dev/chrome/package/bimlffinhbdhgpomhngmnhidjgnfcnoc
- https://chrome-stats.com/d/bimlffinhbdhgpomhngmnhidjgnfcnoc/reviews
- https://chromewebstore.google.com/detail/netflix-skipper-skip-intr/oabcpbggaldpjflfnaoaghfgohnnonca
- https://super-netflix.en.softonic.com/chrome/extension
- https://blog.intersub.cc/best-chrome-extensions-for-netflix-in-2025
- https://netflix-speeder-adjust-playback-speed.en.softonic.com/chrome/extension
- https://videospeeder.com/
- https://github.com/naman03malhotra/auto-skip-for-netflix-and-prime
- https://addons.mozilla.org/en-US/firefox/addon/enhancer-for-youtube/reviews/
- https://www.mrfdev.com/enhancer-for-youtube
- https://chromewebstore.google.com/detail/enhancer-for-youtube/ponfpcnoihfmfllpaingbgckeeldkhle
- https://repairit.wondershare.com/online-video-enhance/enhancer-for-youtube-firefox.html
- https://gist.github.com/thiagobraga/0d4595c90a3472b4d1fc5d54bfd189cf

User pain points:

- https://www.reddit.com/r/netflix/comments/1ajbukr/any_way_to_auto_skip_intro/
- https://www.quora.com/In-Netflix-how-might-I-disable-the-Skip-Intro-pop-up-that-comes-up-for-some-shows
- https://www.reddit.com/r/amazonprime/comments/1apmctu/is_anybody_else_getting_this_many_ads_on_prime/
- https://www.reddit.com/r/AmazonPrimeVideo/comments/1de5d7s/3_min_of_ads_cant_skip_i_paid_yearly_wtf/
- https://www.business-standard.com/entertainment/prime-video-ads-backlash-subscribers-complaints-netflix-ott-free-plan-125112400459_1.html
- https://bestmediainfo.com/mediainfo/ott/marketers-slam-prime-video-ad-experience-over-frequency-and-placement-10516084
- https://www.express.co.uk/showbiz/tv-radio/2089003/six-ad-breaks-hour-viewers
- https://www.ladbible.com/entertainment/tv/amazon-prime-video-adverts-pause-screen-reddit-139792-20240508
- https://advertising.amazon.com/resources/ad-specs/prime-video/pause-ad
- https://databeat.io/knowledge-base/pause-ads-ctv-streaming-yield
- https://windowsreport.com/video-speed-controller-not-working/

Platform changes 2025-2026:

- https://www.netflix.com/tudum/articles/netflix-new-homepage-layout-user-guide
- https://www.whats-on-netflix.com/news/first-look-netflix-new-tv-video-player-redesign/
- https://www.aidigital.com/blog/netflix-advertising
- https://deadline.com/2026/05/netflix-expands-ad-tier-countries-monthly-active-users-1236901705/
- https://www.advanced-television.com/2026/05/14/netflix-ad-tier-rolling-out-in-15-more-countries/
- https://www.flatpanelshd.com/news.php?id=1759474431&subaction=showfull
- https://www.cabletv.com/news/disney-plus-hulu-merger-june-2026-update
- https://whysogeek.com/disney-plus-hulu-app-merger-2026/
- https://smarttvs.org/disney-plus-hulu-merger-2026/
- https://help.hbomax.com/us/Answer/Detail/000002510
- https://9to5google.com/2026/04/08/youtube-starts-showing-90-second-unskippable-ads-to-tv-viewers/
- https://www.androidpolice.com/youtube-skip-ad-button-hidden-test/
- https://www.buildmvpfast.com/blog/youtube-unskippable-ads-monetization-2026/
- https://streamotive.com/blog/news/youtube-unusable-price-hikes-unskippable-ads-2026/
- https://chromewebstore.google.com/detail/auto-ad-skipper-for-youtu/eilmkgepohieignhekhdfjcpnjecliij
- https://github.com/GoogleChromeLabs/picture-in-picture-chrome-extension/issues/113

Internal references: README.md and docs/research.md in this repository; src/shared/defaults.js for the current setting surface.

