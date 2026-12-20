// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyTheme, type Theme } from "./apply";

const midnight: Theme = {
  name: "midnight",
  base: "dark",
  tokens: { "--fx-bg": "#16181d", "--fx-fg": "#e6e6e6", "--fx-accent": "#7a5cff" },
};

const paper: Theme = {
  name: "paper",
  base: "light",
  tokens: { "--fx-bg": "#f6f5f1", "--fx-muted": "#6b7078" },
};

function token(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

beforeEach(() => {
  applyTheme({ name: "empty", base: "dark", tokens: {} });
});

describe("applyTheme", () => {
  it("writes the theme tokens onto documentElement", () => {
    applyTheme(midnight);

    expect(token("--fx-bg")).toBe("#16181d");
    expect(token("--fx-fg")).toBe("#e6e6e6");
    expect(token("--fx-accent")).toBe("#7a5cff");
  });

  it("replaces the previous theme's tokens with the new ones", () => {
    applyTheme(midnight);
    applyTheme(paper);

    // Shared token takes the new value; midnight-only tokens are gone.
    expect(token("--fx-bg")).toBe("#f6f5f1");
    expect(token("--fx-fg")).toBe("");
    expect(token("--fx-accent")).toBe("");
    expect(token("--fx-muted")).toBe("#6b7078");
  });

  it("clears its own keys on an empty token set", () => {
    applyTheme(midnight);
    applyTheme({ name: "reset", base: "dark", tokens: {} });

    expect(token("--fx-bg")).toBe("");
    expect(token("--fx-fg")).toBe("");
    expect(token("--fx-accent")).toBe("");
  });

  it("stamps the theme name on the root element for stylesheet scoping", () => {
    applyTheme(midnight);
    expect(document.documentElement.dataset.theme).toBe("midnight");
    applyTheme(paper);
    expect(document.documentElement.dataset.theme).toBe("paper");
  });

  it("crossfades a switch through the View Transitions API when available", () => {
    const start = vi.fn((callback: () => void) => {
      callback();
      return { finished: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: start,
    });
    applyTheme(midnight);
    applyTheme(paper);

    expect(start).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.theme).toBe("paper");
    expect(token("--fx-muted")).toBe("#6b7078");
    Reflect.deleteProperty(document, "startViewTransition");
  });

  it("skips the crossfade when motion is turned off", () => {
    const start = vi.fn((callback: () => void) => callback());
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: start,
    });
    applyTheme(midnight);
    document.documentElement.dataset.motion = "off";
    applyTheme(paper);

    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("paper");
    delete document.documentElement.dataset.motion;
    Reflect.deleteProperty(document, "startViewTransition");
  });
});
