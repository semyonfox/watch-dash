attribution: off

# watch-dash

Manifest V3 browser extension, plain JavaScript with no build step and no dependencies. The files in the repo are the extension.

- `npm run check` validates the manifest and runs every test suite. CI runs the same command.
- Tests live in `scripts/`. `test-unit.js` pulls in the telemetry and UI recovery suites, so add tests to the existing files.
- The manifest's content-script list is the load order, and optional-site activation reuses it. A new adapter file also has to be added to the script tags in `src/options/options.html`, the registry loader in `scripts/validate-extension.js` and the `loadScripts` lists in `scripts/test-unit.js`.
- Platform selectors belong in `src/content/adapters/`. `src/content/platforms.js` stays data.
- The README's Code Shape section maps every source module. Keep it current when files move.
