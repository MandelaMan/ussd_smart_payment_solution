/**
 * Pin the app shell to the visible viewport.
 *
 * 100dvh is taller than the screen in installed PWAs (translucent status bar),
 * and visualViewport.offsetTop is non-zero when mobile browser chrome covers
 * the top of the layout viewport. Either one clips the header and pushes the
 * bottom nav below the visible area on long pages.
 *
 * Safe-area insets are applied only for the part that still overlaps the
 * visual viewport, so the home indicator does not cover the nav and we do
 * not paint an empty strip under it.
 */
export function lockAppViewport() {
  const root = document.documentElement;
  const probe = ensureSafeProbe();

  const apply = () => {
    const vv = window.visualViewport;
    const offsetTop = vv?.offsetTop ?? 0;
    const height = Math.max(1, Math.round(vv?.height ?? window.innerHeight));
    const layoutHeight = window.innerHeight;
    const style = getComputedStyle(probe);
    const safeTop = parseFloat(style.paddingTop) || 0;
    const safeBottom = parseFloat(style.paddingBottom) || 0;
    const visualBottom = offsetTop + height;
    const topInset = Math.max(0, Math.round(safeTop - offsetTop));
    const bottomInset = Math.max(0, Math.round(visualBottom - (layoutHeight - safeBottom)));
    const belowVisual = Math.max(0, Math.round(layoutHeight - visualBottom));

    root.style.setProperty("--app-top", `${Math.round(offsetTop)}px`);
    root.style.setProperty("--app-height", `${height}px`);
    root.style.setProperty("--app-safe-top", `${topInset}px`);
    root.style.setProperty("--app-safe-bottom", `${bottomInset}px`);
    root.style.setProperty("--app-fixed-bottom", `${belowVisual + bottomInset}px`);
  };

  apply();
  window.addEventListener("resize", apply);
  window.addEventListener("orientationchange", apply);
  window.visualViewport?.addEventListener("resize", apply);
  window.visualViewport?.addEventListener("scroll", apply);

  return () => {
    window.removeEventListener("resize", apply);
    window.removeEventListener("orientationchange", apply);
    window.visualViewport?.removeEventListener("resize", apply);
    window.visualViewport?.removeEventListener("scroll", apply);
  };
}

function ensureSafeProbe() {
  const existing = document.getElementById("sul-safe-probe");
  if (existing) return existing;
  const probe = document.createElement("div");
  probe.id = "sul-safe-probe";
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);";
  document.documentElement.appendChild(probe);
  return probe;
}
