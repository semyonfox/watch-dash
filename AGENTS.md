attribution: off

# watch-dash

`npm run check` runs the manifest validator, the file size and comment checks, the unit suite and the browser suite. Read its errors before editing around them.

- The extension has zero runtime dependencies and no build step. `devDependencies` are for tests only, and nothing in `node_modules` ships. Pin them to an exact release at least two weeks old.
- `src/content/core.js` owns speed, the ad speed override and muting for every site. Site modules only report what is on screen through `core.setAd` and click the player's own buttons.
- Streaming site selectors belong in the `sites` table in `src/content/skips.js`. YouTube lives in `src/content/youtube.js`, plus `youtube-quality.js`, the one script that runs in the page's main world.
- Never click YouTube's skip button. It checks `isTrusted`, and a scripted click is reported to its ad block detection.
- Add tests to the existing files in `scripts/`, not new suites. Behaviour that depends on real media elements, events or layout goes in `test-browser.js`.
