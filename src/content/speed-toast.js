(function registerWatchDashSpeedToast(root) {
  if (root.WatchDashSpeedToast) {
    return;
  }

  root.WatchDashSpeedToast = Object.freeze({
    css: `
      .watch-dash-speed-toast {
        position: fixed;
        left: 50%;
        top: 12vh;
        z-index: 2147483647;
        display: grid;
        grid-template-columns: minmax(0, auto);
        align-items: center;
        min-width: 104px;
        padding: 9px 16px 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        background: rgba(18, 21, 26, 0.94);
        color: #e8ebef;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3), 0 12px 32px rgba(0, 0, 0, 0.35);
        font: 13px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
        opacity: 0;
        transform: translate(-50%, -6px) scale(0.97);
        transition: opacity 120ms cubic-bezier(0.215, 0.61, 0.355, 1), transform 120ms cubic-bezier(0.215, 0.61, 0.355, 1);
      }

      .watch-dash-speed-toast--visible {
        opacity: 1;
        transform: translate(-50%, 0) scale(1);
        transition-duration: 150ms;
      }

      @media (prefers-reduced-motion: reduce) {
        .watch-dash-speed-toast {
          transition: none;
        }
      }

      .watch-dash-speed-toast__label {
        color: #a9b1bb;
        font-size: 12px;
        font-weight: 500;
      }

      .watch-dash-speed-toast__value {
        margin-top: 1px;
        color: #f4f8ff;
        font-size: 26px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
    `,
  });
})(globalThis);
