import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../fs/api", () => ({
  loadConfig: vi.fn(),
  saveConfig: vi.fn(),
}));

import { loadConfig, saveConfig } from "../fs/api";
import { loadAppConfig, persistConfig } from "./config";

const loadConfigMock = vi.mocked(loadConfig);
const saveConfigMock = vi.mocked(saveConfig);

beforeEach(() => {
  loadConfigMock.mockReset();
  saveConfigMock.mockReset();
  saveConfigMock.mockResolvedValue(undefined);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadAppConfig", () => {
  it("returns defaults when the stored config is empty", async () => {
    loadConfigMock.mockResolvedValue("{}");

    await expect(loadAppConfig()).resolves.toEqual({
      version: 1,
      theme: "midnight",
      keymap: {},
      tabs: [],
      activeTabIndex: 0,
    });
  });

  it("falls back to defaults on broken JSON without throwing", async () => {
    loadConfigMock.mockResolvedValue("{not json");

    await expect(loadAppConfig()).resolves.toEqual({
      version: 1,
      theme: "midnight",
      keymap: {},
      tabs: [],
      activeTabIndex: 0,
    });
  });

  it("reads the stored fields over the defaults", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"theme":"paper","keymap":{"theme.toggle":"Ctrl+T"},"tabs":["C:\\\\a","C:\\\\b"],"activeTabIndex":1}',
    );

    await expect(loadAppConfig()).resolves.toEqual({
      version: 1,
      theme: "paper",
      keymap: { "theme.toggle": "Ctrl+T" },
      tabs: ["C:\\a", "C:\\b"],
      activeTabIndex: 1,
    });
  });
});

describe("persistConfig", () => {
  it("debounces bursts into a single saveConfig after 500 ms", () => {
    persistConfig(() => ({ theme: "paper" }));
    vi.advanceTimersByTime(400);
    persistConfig(() => ({ theme: "paper" }));
    persistConfig(() => ({ theme: "paper" }));

    expect(saveConfigMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);

    expect(saveConfigMock).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ theme: "paper" }),
    );
  });

  it("serialises the state at fire time, not at call time", () => {
    let theme = "midnight";
    persistConfig(() => ({ theme }));

    theme = "paper";
    vi.advanceTimersByTime(500);

    expect(saveConfigMock).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ theme: "paper" }),
    );
  });
});
