# ADR-0002 Share control styles across the popup and settings

The popup and settings page use the same controls. Keep the colours and shared control styles in `src/shared/ui.css` and let the page stylesheets handle layout.

OKLCH keeps the light and dark colour steps visually even. Neutral colours lean slightly blue and borders use alpha. In dark mode, lighter surfaces distinguish layers whose shadows would be hard to see.
