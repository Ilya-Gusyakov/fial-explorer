import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../fs/api", () => ({
  loadConfig: vi.fn(),
  saveConfig: vi.fn(),
}));

import { loadConfig, saveConfig } from "../fs/api";
import {
  flushConfig,
  loadAppConfig,
  persistConfig,
  rememberAcceptedPlugins,
  rememberBookmarks,
  rememberFolderViews,
  rememberPersonalize,
  rememberShowHidden,
  rememberSidebarCollapsed,
  rememberSort,
  snapshotConfig,
} from "./config";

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
      theme: "glass-clear",
      keymap: {},
      tabs: [],
      activeTabIndex: 0,
      bookmarks: [],
      acceptedPlugins: {},
      personalize: {},
      sort: { key: "name", descending: false },
      showHidden: false,
      folderViews: {},
      sidebarCollapsed: false,
    });
  });

  it("falls back to defaults on broken JSON without throwing", async () => {
    loadConfigMock.mockResolvedValue("{not json");

    await expect(loadAppConfig()).resolves.toEqual({
      version: 1,
      theme: "glass-clear",
      keymap: {},
      tabs: [],
      activeTabIndex: 0,
      bookmarks: [],
      acceptedPlugins: {},
      personalize: {},
      sort: { key: "name", descending: false },
      showHidden: false,
      folderViews: {},
      sidebarCollapsed: false,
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
      bookmarks: [],
      acceptedPlugins: {},
      personalize: {},
      sort: { key: "name", descending: false },
      showHidden: false,
      folderViews: {},
      sidebarCollapsed: false,
    });
  });

  it("defaults bookmarks to an empty list when the stored config has none", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"theme":"paper","keymap":{},"tabs":["C:\\\\a"],"activeTabIndex":0}',
    );

    await expect(loadAppConfig()).resolves.toEqual({
      version: 1,
      theme: "paper",
      keymap: {},
      tabs: ["C:\\a"],
      activeTabIndex: 0,
      bookmarks: [],
      acceptedPlugins: {},
      personalize: {},
      sort: { key: "name", descending: false },
      showHidden: false,
      folderViews: {},
      sidebarCollapsed: false,
    });
  });

  it("drops non-string bookmark entries from the stored list", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"bookmarks":["C:\\\\docs",42,null,"C:\\\\work"]}',
    );

    await expect(loadAppConfig()).resolves.toMatchObject({
      bookmarks: ["C:\\docs", "C:\\work"],
    });
  });

  it("round-trips bookmarks through load and save", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"bookmarks":["C:\\\\docs","C:\\\\work"]}',
    );

    const config = await loadAppConfig();
    rememberBookmarks(config.bookmarks);
    persistConfig(() => snapshotConfig("midnight"));
    vi.advanceTimersByTime(500);

    const saved = JSON.parse(
      saveConfigMock.mock.calls[0]?.[0] ?? "{}",
    ) as { bookmarks: string[] };
    expect(saved.bookmarks).toEqual(["C:\\docs", "C:\\work"]);

    rememberBookmarks([]);
  });
});

describe("showHidden", () => {
  it("reads the flag from the config and falls back to false", async () => {
    loadConfigMock.mockResolvedValue('{"version":1,"showHidden":true}');
    await expect(loadAppConfig()).resolves.toMatchObject({ showHidden: true });

    loadConfigMock.mockResolvedValue('{"version":1,"showHidden":"yes"}');
    await expect(loadAppConfig()).resolves.toMatchObject({ showHidden: false });
  });

  it("remembers the flag in every snapshot", () => {
    rememberShowHidden(true);
    expect(snapshotConfig("glass-clear").showHidden).toBe(true);

    rememberShowHidden(false);
    expect(snapshotConfig("glass-clear").showHidden).toBe(false);
  });
});

describe("folderViews", () => {
  it("keeps valid layouts, normalizes keys and drops junk", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"folderViews":{"C:\\\\Pictures\\\\":"grid","D:\\\\Docs":"list","E:\\\\x":"tiles","bad":7}}',
    );
    await expect(loadAppConfig()).resolves.toMatchObject({
      folderViews: { "c:\\pictures": "grid", "d:\\docs": "list" },
    });

    loadConfigMock.mockResolvedValue('{"version":1,"folderViews":[]}');
    await expect(loadAppConfig()).resolves.toMatchObject({ folderViews: {} });
  });

  it("carries saved layouts into every snapshot", () => {
    rememberFolderViews({ "c:\\pictures": "grid" });
    expect(snapshotConfig("glass-clear").folderViews).toEqual({ "c:\\pictures": "grid" });
    rememberFolderViews({});
  });
});

describe("sidebarCollapsed", () => {
  it("reads the flag from the config and falls back to false", async () => {
    loadConfigMock.mockResolvedValue('{"version":1,"sidebarCollapsed":true}');
    await expect(loadAppConfig()).resolves.toMatchObject({ sidebarCollapsed: true });

    loadConfigMock.mockResolvedValue('{"version":1,"sidebarCollapsed":"yes"}');
    await expect(loadAppConfig()).resolves.toMatchObject({ sidebarCollapsed: false });

    loadConfigMock.mockResolvedValue('{"version":1,"sidebarCollapsed":false}');
    await expect(loadAppConfig()).resolves.toMatchObject({ sidebarCollapsed: false });
  });

  it("remembers the flag in every snapshot", () => {
    rememberSidebarCollapsed(true);
    expect(snapshotConfig("glass-clear").sidebarCollapsed).toBe(true);
    rememberSidebarCollapsed(false);
  });
});

describe("acceptedPlugins", () => {
  it("reads well-formed accepted records from the stored config", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"theme":"midnight","keymap":{},"tabs":[],"activeTabIndex":0,"bookmarks":[],"acceptedPlugins":{"example":{"version":"0.1.0","entry":"main.js"}}}',
    );

    await expect(loadAppConfig()).resolves.toMatchObject({
      acceptedPlugins: {
        example: { version: "0.1.0", entry: "main.js" },
      },
    });
  });

  it("drops malformed accepted records instead of failing", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"bookmarks":[],"acceptedPlugins":{"bad":42,"half":{"version":"1"},"ok":{"version":"0.1.0","entry":"main.js"}}}',
    );

    await expect(loadAppConfig()).resolves.toMatchObject({
      acceptedPlugins: {
        ok: { version: "0.1.0", entry: "main.js" },
      },
    });
  });

  it("carries remembered acceptedPlugins into every snapshot", () => {
    rememberAcceptedPlugins({
      example: { version: "0.1.0", entry: "main.js" },
    });
    const snapshot = snapshotConfig("midnight");
    expect(snapshot.acceptedPlugins).toEqual({
      example: { version: "0.1.0", entry: "main.js" },
    });
    rememberAcceptedPlugins({});
  });
});

describe("personalize", () => {
  it("reads string and number overrides from the stored config", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"personalize":{"accent":"#ff8800","windowOpacity":0.8,"bad":{"x":1}}}',
    );

    await expect(loadAppConfig()).resolves.toMatchObject({
      personalize: { accent: "#ff8800", windowOpacity: "0.8" },
    });
  });

  it("carries remembered overrides into every snapshot", () => {
    rememberPersonalize({ accent: "#ff8800" });
    const snapshot = snapshotConfig("glass-clear");
    expect(snapshot.personalize).toEqual({ accent: "#ff8800" });
    rememberPersonalize({});
  });
});

describe("sort", () => {
  it("reads a stored sort and falls back on broken values", async () => {
    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"sort":{"key":"size","descending":true}}',
    );
    await expect(loadAppConfig()).resolves.toMatchObject({
      sort: { key: "size", descending: true },
    });

    loadConfigMock.mockResolvedValue(
      '{"version":1,"keymap":{},"sort":{"key":"bogus","descending":"yes"}}',
    );
    await expect(loadAppConfig()).resolves.toMatchObject({
      sort: { key: "name", descending: false },
    });
  });

  it("round-trips the sort through load and save", async () => {
    loadConfigMock.mockResolvedValue("{}");
    const config = await loadAppConfig();
    rememberSort(config.sort);
    persistConfig(() => snapshotConfig("glass-clear"));
    vi.advanceTimersByTime(500);

    const saved = JSON.parse(saveConfigMock.mock.calls[0]?.[0] ?? "{}") as {
      sort: { key: string; descending: boolean };
    };
    expect(saved.sort).toEqual({ key: "name", descending: false });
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

describe("flushConfig", () => {
  it("writes a pending debounced save right away and cancels the timer", async () => {
    persistConfig(() => ({ theme: "first" }));
    persistConfig(() => ({ theme: "latest" }));

    await flushConfig();

    expect(saveConfigMock).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ theme: "latest" }),
    );
    vi.advanceTimersByTime(1000);
    expect(saveConfigMock).toHaveBeenCalledTimes(1);
  });

  it("does nothing when there is no pending save", async () => {
    await flushConfig();
    saveConfigMock.mockClear();

    await flushConfig();

    expect(saveConfigMock).not.toHaveBeenCalled();
  });

  it("resolves even when the save fails and logs the error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    saveConfigMock.mockRejectedValueOnce(new Error("disk full"));
    persistConfig(() => ({ theme: "paper" }));

    await expect(flushConfig()).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
