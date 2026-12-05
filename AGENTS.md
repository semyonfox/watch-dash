attribution: off

# watch-dash

`npm run check` enforces the manifest, adapter registration, README module map and dependency rules. Read its errors before editing around them.

- The extension has zero runtime dependencies and no build step. `devDependencies` are for tests only, and nothing in `node_modules` ships. Pin them to an exact release at least two weeks old.
- Platform selectors belong in `src/content/adapters/`. `src/content/platforms.js` stays data.
- Add tests to the existing files in `scripts/`, not new suites. DOM behaviour that depends on layout, hit testing or selector matching goes in `test-browser.js`.
