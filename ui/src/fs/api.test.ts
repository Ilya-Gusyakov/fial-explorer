import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import {
  addTag,
  cancelOp,
  cleanupCancel,
  cleanupRun,
  cleanupScan,
  clipboardRead,
  clipboardWrite,
  copyPath,
  createDir,
  deletePath,
  dirSizes,
  fileIcons,
  filterFiles,
  fuzzySearch,
  getEntryMeta,
  getEntryMetaBulk,
  hotkeysPath,
  listDir,
  listDrives,
  loadConfig,
  loadHotkeys,
  metaSearch,
  movePath,
  openEntry,
  openNewWindow,
  readPreview,
  removeTag,
  renamePath,
  revealPath,
  saveConfig,
  saveHotkeys,
  searchContent,
  searchDir,
  setAcrylic,
  setColor,
  convertFiles,
  convertTargets,
  setNote,
  shellContextMenu,
  showProperties,
  sysMetrics,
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
      { label: "C:", path: "C:\\", freeBytes: 1, totalBytes: 2, kind: "drive" },
      { label: "D:", path: "D:\\", freeBytes: null, totalBytes: null, kind: "drive" },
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
    await openEntry("C:\\tmp\\report.txt");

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
    expect(invokeMock).toHaveBeenNthCalledWith(6, "fx_open_path", {
      path: "C:\\tmp\\report.txt",
    });
  });
});

describe("shell helpers", () => {
  it("shellContextMenu passes the paths and the background flag", async () => {
    await shellContextMenu(["C:\\tmp\\a.txt"]);
    await shellContextMenu(["C:\\tmp", "C:\\tmp\\b.txt"], true);

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_context_menu", {
      paths: ["C:\\tmp\\a.txt"],
      background: false,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_context_menu", {
      paths: ["C:\\tmp", "C:\\tmp\\b.txt"],
      background: true,
    });
  });

  it("showProperties and revealPath pass the path", async () => {
    await showProperties("C:\\tmp\\a.txt");
    await revealPath("C:\\tmp\\a.txt");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_properties", {
      path: "C:\\tmp\\a.txt",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_reveal_path", {
      path: "C:\\tmp\\a.txt",
    });
  });

  it("clipboard commands read and write text", async () => {
    invokeMock.mockResolvedValueOnce("hello");

    await expect(clipboardRead()).resolves.toBe("hello");
    await clipboardWrite("C:\\tmp\\a.txt");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_clipboard_read");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_clipboard_write", {
      text: "C:\\tmp\\a.txt",
    });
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

describe("entry metadata", () => {
  it("getEntryMeta invokes fx_meta_get and returns the meta", async () => {
    const meta = { note: "hello", color: "red", tags: ["a", "b"] };
    invokeMock.mockResolvedValueOnce(meta);

    await expect(getEntryMeta("C:\\tmp\\a.txt")).resolves.toBe(meta);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_meta_get", {
      path: "C:\\tmp\\a.txt",
    });
  });

  it("getEntryMetaBulk sends the path list to fx_meta_get_many", async () => {
    const bulk = {
      "C:\\tmp\\a.txt": { note: null, color: null, tags: [] },
    };
    invokeMock.mockResolvedValueOnce(bulk);

    await expect(
      getEntryMetaBulk(["C:\\tmp\\a.txt", "C:\\tmp\\b.txt"]),
    ).resolves.toBe(bulk);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_meta_get_many", {
      paths: ["C:\\tmp\\a.txt", "C:\\tmp\\b.txt"],
    });
  });

  it("setNote passes the note through", async () => {
    await setNote("C:\\tmp\\a.txt", "note");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_meta_set_note", {
      path: "C:\\tmp\\a.txt",
      note: "note",
    });
  });

  it("setNote maps an empty note to null", async () => {
    await setNote("C:\\tmp\\a.txt", "");

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_meta_set_note", {
      path: "C:\\tmp\\a.txt",
      note: null,
    });
  });

  it("setColor passes the color or its reset", async () => {
    await setColor("C:\\tmp\\a.txt", "blue");
    await setColor("C:\\tmp\\a.txt", null);

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_meta_set_color", {
      path: "C:\\tmp\\a.txt",
      color: "blue",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_meta_set_color", {
      path: "C:\\tmp\\a.txt",
      color: null,
    });
  });

  it("addTag and removeTag send camelCase arguments", async () => {
    await addTag("C:\\tmp\\a.txt", "work");
    await removeTag("C:\\tmp\\a.txt", "work");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_meta_add_tag", {
      path: "C:\\tmp\\a.txt",
      tag: "work",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_meta_remove_tag", {
      path: "C:\\tmp\\a.txt",
      tag: "work",
    });
  });
});

describe("metaSearch", () => {
  it("invokes fx_meta_search with the query and maxResults", async () => {
    const hits = [
      { path: "c:\\a.txt", kind: { kind: "note" } },
      { path: "c:\\b.txt", kind: { kind: "tag", tag: "work" } },
    ];
    invokeMock.mockResolvedValueOnce(hits);

    await expect(metaSearch("hello", 20)).resolves.toBe(hits);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_meta_search", {
      query: "hello",
      maxResults: 20,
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

describe("hotkeys file", () => {
  it("loads raw ini text and saves it verbatim", async () => {
    invokeMock.mockResolvedValueOnce("[hotkeys]\nnav.down=Ctrl+Shift+Down\n");
    await expect(loadHotkeys()).resolves.toBe(
      "[hotkeys]\nnav.down=Ctrl+Shift+Down\n",
    );
    await saveHotkeys("[hotkeys]\nclip.copy=Ctrl+X\n");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_load_hotkeys");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_save_hotkeys", {
      text: "[hotkeys]\nclip.copy=Ctrl+X\n",
    });
  });

  it("reports the ini file path for the dialog hint", async () => {
    invokeMock.mockResolvedValueOnce("C:\\Users\\me\\AppData\\hotkeys.ini");
    await expect(hotkeysPath()).resolves.toBe(
      "C:\\Users\\me\\AppData\\hotkeys.ini",
    );
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_hotkeys_path");
  });
});

describe("fileIcons", () => {
  it("sends the paths and returns the icon map", async () => {
    invokeMock.mockResolvedValueOnce({
      "C:\\tmp\\a.txt": "data:image/png;base64,AAAA",
      "C:\\tmp\\b.bin": null,
    });

    await expect(fileIcons(["C:\\tmp\\a.txt", "C:\\tmp\\b.bin"])).resolves.toEqual({
      "C:\\tmp\\a.txt": "data:image/png;base64,AAAA",
      "C:\\tmp\\b.bin": null,
    });
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_file_icons", {
      paths: ["C:\\tmp\\a.txt", "C:\\tmp\\b.bin"],
    });
  });
});

describe("sysMetrics", () => {
  it("invokes fx_sys_metrics and returns the snapshot", async () => {
    const metrics = {
      cpuPercent: 12.5,
      memTotalBytes: 1000,
      memUsedBytes: 400,
      memPercent: 40,
      gpuPercent: null,
    };
    invokeMock.mockResolvedValueOnce(metrics);

    await expect(sysMetrics()).resolves.toEqual(metrics);
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_sys_metrics");
  });
});

describe("openNewWindow", () => {
  it("sends the folder (or null) to the new-window command", async () => {
    await openNewWindow("C:\\games");
    await openNewWindow(null);

    expect(invokeMock).toHaveBeenNthCalledWith(1, "fx_open_new_window", {
      folder: "C:\\games",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "fx_open_new_window", {
      folder: null,
    });
  });
});

describe("conversion", () => {
  it("asks the backend for the shared target formats of the dragged files", async () => {
    invokeMock.mockResolvedValueOnce(["jpg", "webp"]);

    await expect(
      convertTargets(["C:\\pics\\a.png", "C:\\pics\\b.png"]),
    ).resolves.toEqual(["jpg", "webp"]);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_convert_targets", {
      paths: ["C:\\pics\\a.png", "C:\\pics\\b.png"],
    });
  });

  it("sends the paths and the chosen target format", async () => {
    const reply = { converted: ["C:\\pics\\a.jpg"], failed: [] };
    invokeMock.mockResolvedValueOnce(reply);

    await expect(convertFiles(["C:\\pics\\a.png"], "jpg")).resolves.toEqual(
      reply,
    );

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_convert", {
      paths: ["C:\\pics\\a.png"],
      target: "jpg",
    });
  });
});

describe("searchContent", () => {
  it("sends the default content search options and returns the hits", async () => {
    const hits = [
      {
        name: "a.txt",
        path: "C:\\tmp\\a.txt",
        kind: "file",
        size: 10,
        modifiedMs: 123,
        line: 3,
        snippet: "hello world",
      },
    ];
    invokeMock.mockResolvedValueOnce(hits);

    await expect(searchContent("C:\\tmp", "hello")).resolves.toEqual(hits);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_search_content", {
      root: "C:\\tmp",
      query: "hello",
      options: {
        maxResults: 100,
        maxFileBytes: 524288,
        maxFiles: 5000,
        caseSensitive: false,
        includeHidden: false,
        extensions: [],
      },
    });
  });

  it("merges partial options over the defaults", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await searchContent("C:\\tmp", "needle", {
      maxResults: 5,
      caseSensitive: true,
      extensions: ["md", "txt"],
    });

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_search_content", {
      root: "C:\\tmp",
      query: "needle",
      options: {
        maxResults: 5,
        maxFileBytes: 524288,
        maxFiles: 5000,
        caseSensitive: true,
        includeHidden: false,
        extensions: ["md", "txt"],
      },
    });
  });
});

describe("filterFiles", () => {
  it("sends the default options and returns the entries", async () => {
    const entries = [
      {
        name: "a.pdf",
        path: "C:\\tmp\\a.pdf",
        kind: "file",
        size: 2,
        modifiedMs: null,
        hidden: false,
      },
    ];
    invokeMock.mockResolvedValueOnce(entries);

    await expect(filterFiles("C:\\tmp")).resolves.toEqual(entries);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_filter_files", {
      root: "C:\\tmp",
      options: { maxResults: 100, includeHidden: false, extensions: [] },
    });
  });

  it("merges overrides over the defaults", async () => {
    invokeMock.mockResolvedValueOnce([]);

    await filterFiles("C:\\tmp", { maxResults: 50, extensions: ["pdf"] });

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_filter_files", {
      root: "C:\\tmp",
      options: { maxResults: 50, includeHidden: false, extensions: ["pdf"] },
    });
  });
});

describe("dirSizes", () => {
  it("sends the paths and returns the size map", async () => {
    const sizes = { "C:\\a": 1024, "C:\\b": 0 };
    invokeMock.mockResolvedValueOnce(sizes);

    await expect(dirSizes(["C:\\a", "C:\\b"])).resolves.toEqual(sizes);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_dir_sizes", {
      paths: ["C:\\a", "C:\\b"],
      fresh: false,
    });
  });

  it("asks for a fresh recomputation when requested", async () => {
    invokeMock.mockResolvedValueOnce({ "C:\\a": 2048 });

    await expect(dirSizes(["C:\\a"], true)).resolves.toEqual({ "C:\\a": 2048 });

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_dir_sizes", {
      paths: ["C:\\a"],
      fresh: true,
    });
  });
});

describe("cleanup commands", () => {
  it("scan returns the backend categories", async () => {
    const categories = [
      { id: "user-temp", bytes: 10, files: 1, available: true },
    ];
    invokeMock.mockResolvedValueOnce(categories);

    await expect(cleanupScan()).resolves.toEqual(categories);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_cleanup_scan");
  });

  it("run sends the selected category ids", async () => {
    const result = { freedBytes: 10, removedFiles: 1, skippedFiles: 0, cancelled: false };
    invokeMock.mockResolvedValueOnce(result);

    await expect(cleanupRun(["user-temp", "recycle-bin"])).resolves.toEqual(result);

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_cleanup_run", {
      ids: ["user-temp", "recycle-bin"],
    });
  });

  it("cancel invokes the stop command", async () => {
    await cleanupCancel();

    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_cleanup_cancel");
  });
});

describe("setAcrylic", () => {
  it("sends the enabled flag to the backend", async () => {
    await setAcrylic(true);
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("fx_set_acrylic", {
      enabled: true,
    });

    await setAcrylic(false);
    expect(invokeMock).toHaveBeenLastCalledWith("fx_set_acrylic", {
      enabled: false,
    });
  });
});
