---
name: delete-comment
description: Use when asked to audit, delete or explain code comments in watch-dash. Classify them and keep the per-file comment baseline in sync.
---

# Delete comments

1. Inspect comments in the project's source, scripts, tests and CI. Skip generated and vendored code, fixtures and migration folders. Leave applied migrations untouched.
2. Delete tautologies that repeat the code and stale descriptions that no longer apply. Delete excuses for workarounds and, when authorised, file one issue per workaround. Group trivial follow-ups.
3. Keep short local decision records inline. Keep security, deploy-safety, authentication and data-safety reasoning inline. Move longer or cross-file decisions to the existing ADR directory. Leave at most one line containing only the ADR identifier where the decision matters locally.
4. Run `node scripts/check-comments.js --print` after staging any new source files. Compare the output with `scripts/comment-baseline.json`. Remove counts that dropped and entries that reached zero. New files start at zero. A count may rise only when the same PR justifies the new comments and updates the file's baseline entry.
5. The check exempts tool directives, licence headers, shebangs and ADR pointers. Run `npm run check` and report the category counts, lines removed and comments kept. Report issue links or follow-ups that still need authorisation.
