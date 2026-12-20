// Runtime theming through CSS custom properties.
//
// A theme only overrides the subset of `--fx-*` tokens it declares; everything
// else keeps the `:root` values from app.css. To make switching back honest,
// the variables written by the previous applyTheme call are removed first, so a
// narrower theme never leaks tokens of a wider one.

export interface Theme {
  name: string;
  base: "dark" | "light";
  tokens: Record<string, string>;
}

/** Variable names written by the most recent applyTheme call. */
let appliedNames: string[] = [];

export function applyTheme(theme: Theme): void {
  const update = (): void => {
    const style = document.documentElement.style;

    for (const name of appliedNames) {
      style.removeProperty(name);
    }

    appliedNames = Object.keys(theme.tokens);
    for (const [name, value] of Object.entries(theme.tokens)) {
      style.setProperty(name, value);
    }
    // Lets stylesheet rules target one theme (e.g. a glass layout variant)
    // without baking conditional logic into every component.
    document.documentElement.dataset.theme = theme.name;
  };

  // Switching between two themes crossfades the whole window through the
  // View Transitions API when it is available (Chromium/WebView2) and the
  // user has not turned animations off; the first theme simply applies.
  const motionOff =
    document.documentElement.dataset.motion === "off" ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (
    typeof document.startViewTransition === "function" &&
    !motionOff &&
    appliedNames.length > 0
  ) {
    document.startViewTransition(update);
    return;
  }
  update();
}
