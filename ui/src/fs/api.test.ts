import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import {
  cancelOp,
  copyPath,
  createDir,
  deletePath,
  fuzzySearch,
  listDir,
  listDrives,
  loadConfig,
  movePath,
  readPreview,
  renamePath,
  saveConfig,
  searchDir,
} from "./api";

const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
});

describe("listDir", () => {
  it("sends the path and the default options", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await listDir("C:\\Users\\me");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_list_dir", {
      path: "C:\\Users\\me",
      options: {
        showHidden: false,
        dirsFirst: true,
        sort: "name",
        descending: false,
      },
    });
  });

  it("merges partial options over the defaults", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await listDir("C:\\tmp", { showHidden: true, sort: "size" });

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_list_dir", {
      path: "C:\\tmp",
      options: {
        showHidden: true,
        dirsFirst: true,
        sort: "size",
        descending: false,
      },
    });
  });
});

describe("listDrives", () => {
  it("invokes fx_list_drives with no arguments", async () => {
    const drives = [
      { label: "C:", path: "C:\\", freeBytes: 1, totalBytes: 2 },
      { label: "D:", path: "D:\\", freeBytes: null, totalBytes: null },
    ];
    invokeMock.mockResolvedValueOnce(drives);

    await expect(listDrives()).resolves.toBe(drives);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_list_drives", {});
  });
});

describe("searchDir", () => {
  it("sends camelCase options with defaults", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await searchDir("C:\\tmp", "report");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_search", {
      root: "C:\\tmp",
      query: "report",
      options: {
        maxResults: 500,
        caseSensitive: false,
        includeHidden: false,
      },
    });
  });

  it("passes overrides through", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await searchDir("C:\\tmp", "x", { maxResults: 5, caseSensitive: true });

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_search", {
      root: "C:\\tmp",
      query: "x",
      options: {
        maxResults: 5,
        caseSensitive: true,
        includeHidden: false,
      },
    });
  });
});

describe("fuzzySearch", () => {
  it("sends camelCase options with defaults", async () => {
    invokeMock.mockResolvedValueOnce({ entries: [], ready: false });

    const reply = await fuzzySearch("C:\\tmp", "rpt");

    expect(reply).toEqual({ entries: [], ready: false });
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_fuzzy_search", {
      root: "C:\\tmp",
      query: "rpt",
      options: {
        maxResults: 100,
        includeHidden: false,
      },
    });
  });

  it("passes overrides through", async () => {
    const entries = [
      { name: "report.txt", path: "C:\\tmp\\report.txt", kind: "file" },
    ];
    invokeMock.mockResolvedValueOnce({ entries, ready: true });

    const reply = await fuzzySearch("C:\\tmp", "rpt", {
      maxResults: 3,
      includeHidden: true,
    });

    expect(reply).toEqual({ entries, ready: true });
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_fuzzy_search", {
      root: "C:\\tmp",
      query: "rpt",
      options: {
        maxResults: 3,
        includeHidden: true,
      },
    });
  });
});

describe("mutating commands", () => {
  it("renamePath sends newName in camelCase", async () => {
    invokeMock.mockResolvedValueOnce("C:\\tmp\\new.txt");

    await renamePath("C:\\tmp\\old.txt", "new.txt");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_rename", {
      src: "C:\\tmp\\old.txt",
      newName: "new.txt",
    });
  });

  it("createDir, deletePath, copyPath, movePath and cancelOp use camelCase ids", async () => {
    await createDir("C:\\tmp", "sub");
    await deletePath("C:\\tmp\\sub", true);
    await copyPath("C:\\a", "C:\\b", 7);
    await movePath("C:\\a", "C:\\b", 8);
    await cancelOp(7);

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_create_dir", {
      parent: "C:\\tmp",
      name: "sub",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_delete", {
      path: "C:\\tmp\\sub",
      permanent: true,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "fx_copy", {
      src: "C:\\a",
      dst: "C:\\b",
      opId: 7,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(4, "fx_move", {
      src: "C:\\a",
      dst: "C:\\b",
      opId: 8,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(5, "fx_cancel_op", { opId: 7 });
  });
});

describe("readPreview", () => {
  it("invokes fx_read_preview with the path", async () => {
    invokeMock.mockResolvedValueOnce("hello");

    await expect(readPreview("C:\\tmp\\a.txt")).resolves.toBe("hello");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_read_preview", {
      path: "C:\\tmp\\a.txt",
    });
  });
});

describe("config", () => {
  it("round-trips through the config commands", async () => {
    invokeMock.mockResolvedValueOnce('{"version":1}');

    await expect(loadConfig()).resolves.toBe('{"version":1}');
    await saveConfig('{"version":1}');

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_load_config");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_save_config", {
      json: '{"version":1}',
    });
  });
});
