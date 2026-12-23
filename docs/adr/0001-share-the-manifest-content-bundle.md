# ADR-0001 Share the manifest's content bundle

The extension loads its content modules into a shared scope. Each module must run after the modules whose globals it reads, so `settings.js` comes before `core.js`, and every site module comes after both.

The manifest owns the order. Sites the user enables get `siteScriptFiles` from `src/shared/settings.js`, which is the manifest's core bundle plus the skips table so self-hosted players like Jellyfin work on any address. The service worker registers that list when a site is granted and again on every update, so earlier registrations never point at files that have moved. The popup only injects it into the open tab, so the site works before a reload. The validator checks that the list matches the manifest's core bundle.
