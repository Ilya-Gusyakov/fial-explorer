import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  selectEntries,
  selectError,
  selectLoading,
  selectSelection,
  tabPath,
  useStore,
  visibleEntries,
  type Pane,
} from "./store";
import type { DeleteHooks, OpsHooks, OpStatus } from "../fs/ops";
import type { Entry } from "../fs/api";
import { CLEANUP_PATH } from "../cleanup/cleanup";

vi.mock("../fs/api", () => ({
  listDir: vi.fn(),
  openEntry: vi.fn(),
  convertFiles: vi.fn(),
  dirSizes: vi.fn(),
  cancelOp: vi.fn(),
  clipboardFiles: vi.fn(),
  clipboardWriteFiles: vi.fn(),
}));

vi.mock("../fs/ops", () => ({
  runOps: vi.fn(),
  deleteEntries: vi.fn(),
  renameEntry: vi.fn(),
}));

const {
  listDir,
  openEntry,
  convertFiles,
  dirSizes,
  cancelOp,
  clipboardFiles,
  clipboardWriteFiles,
} = vi.mocked(await import("../fs/api"));
const { runOps, deleteEntries, renameEntry } = vi.mocked(await import("../fs/ops"));

function entry(path: string, kind: Entry["kind"] = "file"): Entry {
  return {
    name: path.split(/[\\/]/).pop() ?? path,
    path,
    kind,
    size: 1,
    modifiedMs: 0,
    hidden: false,
  };
}

/** Seeds a single-pane tab and activates it; pane fields come from `pane`. */
function seedTab(pane: Partial<Pane> = {}): void {
  useStore.setState({
    tabs: [
      {
        id: "tab-seed",
        panes: [
          {
            path: "C:\\a",
            entries: [],
            selection: [],
            anchor: null,
            cursor: null,
            loading: false,
            error: null,
            ...pane,
          },
        ],
        activePaneIndex: 0,
      },
    ],
    activeId: "tab-seed",
  });
}

/** Patches the active pane of the active tab. */
function patchActivePane(patch: Partial<Pane>): void {
  const state = useStore.getState();
  useStore.setState({
    tabs: state.tabs.map((tab) =>
      tab.id === state.activeId
        ? {
            ...tab,
            panes: tab.panes.map((pane, i) =>
              i === tab.activePaneIndex ? { ...pane, ...patch } : pane,
            ),
          }
        : tab,
    ),
  });
}

/** The only tab of the store; throws when the store has none. */
function onlyTab() {
  const tab = useStore.getState().tabs[0];
  if (tab === undefined) throw new Error("no tab");
  return tab;
}

/** Waits until the predicate holds; split loading lands in later microtasks. */
async function until(predicate: () => boolean): Promise<void> {
  await vi.waitFor(predicate);
}

beforeEach(() => {
  listDir.mockReset();
  listDir.mockResolvedValue([]);
  runOps.mockReset();
  runOps.mockResolvedValue([]);
  deleteEntries.mockReset();
  deleteEntries.mockResolvedValue(undefined);
  cancelOp.mockReset();
  cancelOp.mockResolvedValue(undefined);
  clipboardFiles.mockReset();
  clipboardFiles.mockResolvedValue([]);
  clipboardWriteFiles.mockReset();
  clipboardWriteFiles.mockResolvedValue(undefined);
  convertFiles.mockReset();
  convertFiles.mockResolvedValue({ converted: [], failed: [] });
  dirSizes.mockReset();
  dirSizes.mockResolvedValue({});
  renameEntry.mockReset();
  renameEntry.mockResolvedValue("");
  useStore.setState({
    tabs: [],
    activeId: null,
    clipboard: null,
    opJob: null,
    sort: { key: "name", descending: false },
    showHidden: false,
    folderViews: {},
    folderSizes: {},
    metaVersion: 0,
  });
});

describe("openTab", () => {
  it("adds a tab, activates it and lists the directory", async () => {
    listDir.mockResolvedValue([entry("C:\\a\\x.txt")]);

    await useStore.getState().openTab("C:\\a");

    expect(useStore.getState().tabs.map(tabPath)).toEqual(["C:\\a"]);
    expect(useStore.getState().activeId).not.toBeNull();
    expect(selectEntries(useStore.getState()).map((e) => e.path)).toEqual([
      "C:\\a\\x.txt",
    ]);
    expect(selectLoading(useStore.getState())).toBe(false);
  });

  it("does not duplicate a tab for the same path", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().openTab("C:\\b");
    await useStore.getState().openTab("C:\\a");

    expect(useStore.getState().tabs.map(tabPath)).toEqual(["C:\\a", "C:\\b"]);
    expect(
      useStore.getState().tabs.find((t) => tabPath(t) === "C:\\a")?.id,
    ).toBe(useStore.getState().activeId);
  });
});

describe("openTargets", () => {
  it("opens a tab for every target and selects the requested entry", async () => {
    listDir.mockImplementation(async (path: string) =>
      path === "C:\\docs" ? [entry("C:\\docs\\a.txt"), entry("C:\\docs\\b.txt")] : [],
    );

    await useStore.getState().openTargets([
      { dir: "C:\\docs", select: "C:\\docs\\b.txt" },
      { dir: "D:\\games", select: null },
    ]);

    const tabs = useStore.getState().tabs;
    expect(tabs.map(tabPath)).toEqual(["C:\\docs", "D:\\games"]);
    const docs = tabs[0]?.panes[0];
    expect(docs?.selection).toEqual(["C:\\docs\\b.txt"]);
    expect(useStore.getState().activeId).toBe(tabs[1]?.id);
  });

  it("does nothing for an empty target list", async () => {
    await useStore.getState().openTargets([]);

    expect(useStore.getState().tabs).toEqual([]);
    expect(listDir).not.toHaveBeenCalled();
  });
});

describe("closeTab", () => {
  it("activates a neighbour when the active tab closes", async () => {
    await useStore.getState().openTab("C:\\a");
    const firstId = useStore.getState().activeId;
    await useStore.getState().openTab("C:\\b");
    const secondId = useStore.getState().activeId;
    expect(secondId).not.toBeNull();
    if (secondId === null) throw new Error("unreachable");

    useStore.getState().closeTab(secondId);

    expect(useStore.getState().activeId).toBe(firstId);
    expect(useStore.getState().tabs.map(tabPath)).toEqual(["C:\\a"]);
  });

  it("allows closing the last tab", async () => {
    listDir.mockResolvedValue([entry("C:\\a\\x.txt")]);
    await useStore.getState().openTab("C:\\a");
    const onlyId = useStore.getState().activeId;
    expect(onlyId).not.toBeNull();
    if (onlyId === null) throw new Error("unreachable");

    useStore.getState().closeTab(onlyId);

    expect(useStore.getState().tabs).toEqual([]);
    expect(useStore.getState().activeId).toBeNull();
    // A tabless workspace must not show ghost rows of the closed folder.
    expect(selectEntries(useStore.getState())).toEqual([]);
    expect(selectSelection(useStore.getState())).toEqual([]);
  });
});

describe("selection", () => {
  it("selectNext starts at the first entry", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });

    useStore.getState().selectNext();

    expect(selectSelection(useStore.getState())).toEqual(["x1"]);
  });

  it("selectPrev from nothing lands on the last entry", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });

    useStore.getState().selectPrev();

    expect(selectSelection(useStore.getState())).toEqual(["x3"]);
  });

  it("clamps at both ends", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });
    patchActivePane({ selection: ["x3"], cursor: "x3", anchor: "x3" });
    useStore.getState().selectNext();
    expect(selectSelection(useStore.getState())).toEqual(["x3"]);
    patchActivePane({ selection: ["x1"], cursor: "x1", anchor: "x1" });
    useStore.getState().selectPrev();
    expect(selectSelection(useStore.getState())).toEqual(["x1"]);
  });

  it("stays empty for an empty listing", () => {
    seedTab();

    useStore.getState().selectNext();

    expect(selectSelection(useStore.getState())).toEqual([]);
  });

  it("select replaces the selection and sets the range anchor", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });
    useStore.getState().select("x1");
    useStore.getState().select("x2");

    const pane = onlyTab().panes[0];
    expect(selectSelection(useStore.getState())).toEqual(["x2"]);
    expect(pane?.anchor).toBe("x2");
    expect(pane?.cursor).toBe("x2");
  });

  it("toggleSelection adds and removes paths (Ctrl-click)", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });
    useStore.getState().select("x1");
    useStore.getState().toggleSelection("x3");
    expect(selectSelection(useStore.getState())).toEqual(["x1", "x3"]);

    useStore.getState().toggleSelection("x1");
    expect(selectSelection(useStore.getState())).toEqual(["x3"]);
    expect(onlyTab().panes[0]?.anchor).toBe("x1");
  });

  it("selectRange selects everything between the anchor and the target", () => {
    seedTab({
      entries: [entry("x1"), entry("x2"), entry("x3"), entry("x4")],
      anchor: "x2",
      cursor: "x2",
      selection: ["x2"],
    });

    useStore.getState().selectRange("x4");

    expect(selectSelection(useStore.getState())).toEqual(["x2", "x3", "x4"]);
    // The anchor stays put, so a second Shift-click shrinks the range again.
    useStore.getState().selectRange("x1");
    expect(selectSelection(useStore.getState())).toEqual(["x1", "x2"]);
  });

  it("selectRange without an anchor selects just the target", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });

    useStore.getState().selectRange("x2");

    expect(selectSelection(useStore.getState())).toEqual(["x2"]);
    expect(onlyTab().panes[0]?.anchor).toBe("x2");
  });

  it("Shift+arrow extends the range from the anchor", () => {
    seedTab({
      entries: [entry("x1"), entry("x2"), entry("x3"), entry("x4")],
      selection: ["x2"],
      anchor: "x2",
      cursor: "x2",
    });

    useStore.getState().selectNext(true);
    expect(selectSelection(useStore.getState())).toEqual(["x2", "x3"]);
    useStore.getState().selectNext(true);
    useStore.getState().selectNext(true); // clamped at x4
    expect(selectSelection(useStore.getState())).toEqual(["x2", "x3", "x4"]);
    useStore.getState().selectPrev(true);
    expect(selectSelection(useStore.getState())).toEqual(["x2", "x3"]);
  });

  it("focus-only arrows move the cursor without changing the selection", () => {
    seedTab({
      entries: [entry("x1"), entry("x2"), entry("x3")],
      selection: ["x1"],
      anchor: "x1",
      cursor: "x1",
    });

    useStore.getState().selectNext(false, true);
    expect(onlyTab().panes[0]?.cursor).toBe("x2");
    expect(selectSelection(useStore.getState())).toEqual(["x1"]);
    expect(onlyTab().panes[0]?.anchor).toBe("x1");

    useStore.getState().selectPrev(false, true);
    expect(onlyTab().panes[0]?.cursor).toBe("x1");
    expect(selectSelection(useStore.getState())).toEqual(["x1"]);
  });

  it("selectAll and clearSelection cover the listing", () => {
    seedTab({ entries: [entry("x1"), entry("x2"), entry("x3")] });

    useStore.getState().selectAll();
    expect(selectSelection(useStore.getState())).toEqual(["x1", "x2", "x3"]);
    expect(onlyTab().panes[0]?.cursor).toBe("x3");

    useStore.getState().clearSelection();
    expect(selectSelection(useStore.getState())).toEqual([]);
    expect(onlyTab().panes[0]?.anchor).toBeNull();

    useStore.getState().selectPaths(["x2", "x3"]);
    expect(selectSelection(useStore.getState())).toEqual(["x2", "x3"]);
    expect(onlyTab().panes[0]?.cursor).toBe("x3");
  });
});

describe("navigation", () => {
  it("activateEntry opens directories", async () => {
    await useStore.getState().openTab("C:\\a");
    listDir.mockResolvedValue([]);

    await useStore.getState().activateEntry(entry("C:\\a\\sub", "dir"));

    expect(listDir).toHaveBeenCalledWith("C:\\a\\sub", { showHidden: false, sort: "name", descending: false });
    expect(tabPath(onlyTab())).toBe("C:\\a\\sub");
  });

  it("activateEntry opens plain files with the system handler", async () => {
    await useStore.getState().openTab("C:\\a");
    const calls = listDir.mock.calls.length;

    await useStore.getState().activateEntry(entry("C:\\a\\x.txt", "file"));

    expect(listDir.mock.calls.length).toBe(calls);
    expect(openEntry).toHaveBeenCalledWith("C:\\a\\x.txt");
  });

  it("goUp walks to the parent directory", async () => {
    await useStore.getState().openTab("C:\\a\\b");
    listDir.mockResolvedValue([]);

    await useStore.getState().goUp();

    expect(listDir).toHaveBeenLastCalledWith("C:\\a", { showHidden: false, sort: "name", descending: false });
    expect(tabPath(onlyTab())).toBe("C:\\a");
  });

  it("goUp stays at the drive root", async () => {
    await useStore.getState().openTab("C:\\");
    const calls = listDir.mock.calls.length;

    await useStore.getState().goUp();

    expect(listDir.mock.calls.length).toBe(calls);
  });

  it("reports failures through error instead of throwing", async () => {
    listDir.mockRejectedValue("boom");

    await useStore.getState().openTab("C:\\nope");

    expect(selectError(useStore.getState())).toContain("boom");
    expect(selectLoading(useStore.getState())).toBe(false);
  });
});

describe("clipboard", () => {
  it("copySelection remembers the selection as copy", () => {
    seedTab({ selection: ["C:\\a\\x.txt"] });

    useStore.getState().copySelection();

    expect(useStore.getState().clipboard).toEqual({
      mode: "copy",
      paths: ["C:\\a\\x.txt"],
    });
  });

  it("copySelection and cutSelection carry every selected path", () => {
    seedTab({ selection: ["C:\\a\\x.txt", "C:\\a\\y.txt"] });

    useStore.getState().copySelection();
    expect(useStore.getState().clipboard).toEqual({
      mode: "copy",
      paths: ["C:\\a\\x.txt", "C:\\a\\y.txt"],
    });

    useStore.getState().cutSelection();
    expect(useStore.getState().clipboard).toEqual({
      mode: "cut",
      paths: ["C:\\a\\x.txt", "C:\\a\\y.txt"],
    });
  });

  it("cutSelection remembers the selection as cut", () => {
    seedTab({ selection: ["C:\\a\\x.txt"] });

    useStore.getState().cutSelection();

    expect(useStore.getState().clipboard).toEqual({
      mode: "cut",
      paths: ["C:\\a\\x.txt"],
    });
  });

  it("paste is a no-op without a clipboard", async () => {
    await useStore.getState().openTab("C:\\dst");
    const calls = listDir.mock.calls.length;

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
    expect(listDir.mock.calls.length).toBe(calls);
  });

  it("paste copies files from the system clipboard when the app clipboard is empty", async () => {
    await useStore.getState().openTab("C:\\dst");
    clipboardFiles.mockResolvedValue(["C:\\outside\\photo.png"]);
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().paste();

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "copy",
      ["C:\\outside\\photo.png"],
      "C:\\dst",
      expect.any(Object),
    );
  });

  it("copySelection also writes the paths into the system clipboard", () => {
    seedTab({ selection: ["C:\\a\\x.txt"] });

    useStore.getState().copySelection();

    expect(clipboardWriteFiles).toHaveBeenCalledExactlyOnceWith(["C:\\a\\x.txt"], false);
  });

  it("paste is a no-op without an active tab", async () => {
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\a"] } });

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
  });

  it("paste copies into the active tab, keeps the clipboard and reloads", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({
      clipboard: { mode: "copy", paths: ["C:\\src\\a.txt", "C:\\src\\b.txt"] },
    });
    runOps.mockResolvedValue(["done", "done"]);

    await useStore.getState().paste();

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "copy",
      ["C:\\src\\a.txt", "C:\\src\\b.txt"],
      "C:\\dst",
      expect.any(Object),
    );
    expect(useStore.getState().clipboard).toEqual({
      mode: "copy",
      paths: ["C:\\src\\a.txt", "C:\\src\\b.txt"],
    });
    expect(useStore.getState().opJob).toMatchObject({
      kind: "copy",
      state: "done",
      count: 2,
      name: "a.txt",
    });
    expect(listDir).toHaveBeenLastCalledWith("C:\\dst", { showHidden: false, sort: "name", descending: false });
  });

  it("paste with cut clears the clipboard after success", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "cut", paths: ["C:\\src\\a.txt"] } });
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().paste();

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "move",
      ["C:\\src\\a.txt"],
      "C:\\dst",
      expect.any(Object),
    );
    expect(useStore.getState().clipboard).toBeNull();
  });

  it("paste refuses to drop a folder into itself without touching the API", async () => {
    await useStore.getState().openTab("C:\\a");
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\a"] } });

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
    expect(selectError(useStore.getState())).toContain("самой себя");
  });

  it("paste refuses to drop a folder into its own subtree", async () => {
    await useStore.getState().openTab("C:\\a\\sub");
    useStore.setState({ clipboard: { mode: "cut", paths: ["C:\\a"] } });

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
    expect(selectError(useStore.getState())).toContain("самой себя");
  });

  it("reports paste failures through error and clears the operation", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\src\\a.txt"] } });
    runOps.mockRejectedValue(new Error("disk full"));

    await useStore.getState().paste();

    expect(selectError(useStore.getState())).toContain("disk full");
    expect(useStore.getState().opJob).toMatchObject({
      state: "error",
      error: expect.stringContaining("disk full"),
    });
  });
});

describe("renameSelection", () => {
  it("renames the selection and reloads the listing", async () => {
    await useStore.getState().openTab("C:\\a");
    patchActivePane({ selection: ["C:\\a\\old.txt"] });
    renameEntry.mockResolvedValue("C:\\a\\new.txt");

    await useStore.getState().renameSelection("new.txt");

    expect(renameEntry).toHaveBeenCalledExactlyOnceWith("C:\\a\\old.txt", "new.txt");
    expect(listDir).toHaveBeenLastCalledWith("C:\\a", { showHidden: false, sort: "name", descending: false });
  });

  it("does nothing without a selection", async () => {
    await useStore.getState().openTab("C:\\a");

    await useStore.getState().renameSelection("new.txt");

    expect(renameEntry).not.toHaveBeenCalled();
  });

  it("does nothing when several entries are selected", async () => {
    await useStore.getState().openTab("C:\\a");
    patchActivePane({ selection: ["C:\\a\\a.txt", "C:\\a\\b.txt"] });

    await useStore.getState().renameSelection("new.txt");

    expect(renameEntry).not.toHaveBeenCalled();
  });

  it("reports failures through error", async () => {
    await useStore.getState().openTab("C:\\a");
    patchActivePane({ selection: ["C:\\a\\old.txt"] });
    renameEntry.mockRejectedValue(new Error("invalid name"));

    await useStore.getState().renameSelection("");

    expect(selectError(useStore.getState())).toContain("invalid name");
  });
});

describe("dropEntries", () => {
  it("moves the dragged paths into a folder and reloads the panes", async () => {
    seedTab({
      path: "C:\\a",
      entries: [entry("C:\\a\\x.txt")],
      selection: ["C:\\a\\x.txt"],
    });
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().dropEntries(["C:\\a\\x.txt"], "C:\\a\\sub", "move");

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "move",
      ["C:\\a\\x.txt"],
      "C:\\a\\sub",
      expect.any(Object),
    );
    // The pane showing the source folder gets relisted (the destination is
    // not open in this tab, so only the source pane is refreshed).
    const calls = listDir.mock.calls.map((call) => call[0]);
    expect(calls).toContain("C:\\a");
    expect(useStore.getState().opJob).toMatchObject({ kind: "move", state: "done" });
    expect(selectSelection(useStore.getState())).toEqual([]);
  });

  it("copies with the copy mode", async () => {
    seedTab({ path: "C:\\a", entries: [entry("C:\\a\\x.txt")] });
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().dropEntries(["C:\\a\\x.txt"], "D:\\backup", "copy");

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "copy",
      ["C:\\a\\x.txt"],
      "D:\\backup",
      expect.any(Object),
    );
  });

  it("refuses to drop a folder into itself or its subtree", async () => {
    seedTab({ path: "C:\\a", entries: [] });

    await useStore.getState().dropEntries(["C:\\a"], "C:\\a\\sub", "move");

    expect(runOps).not.toHaveBeenCalled();
    expect(selectError(useStore.getState())).toContain("самой себя");
  });

  it("ignores paths that already sit in the destination folder", async () => {
    seedTab({ path: "C:\\a", entries: [entry("C:\\a\\x.txt")] });

    await useStore.getState().dropEntries(["C:\\a\\x.txt"], "C:\\a", "move");

    expect(runOps).not.toHaveBeenCalled();
  });

  it("reports failures through error and clears the operation", async () => {
    seedTab({ path: "C:\\a", entries: [entry("C:\\a\\x.txt")] });
    runOps.mockRejectedValue(new Error("disk full"));

    await useStore.getState().dropEntries(["C:\\a\\x.txt"], "D:\\dst", "copy");

    expect(selectError(useStore.getState())).toContain("disk full");
    expect(useStore.getState().opJob).toMatchObject({ state: "error" });
  });

  it("updates a destination pane living in another tab", async () => {
    useStore.setState({
      tabs: [
        {
          id: "tab-src",
          panes: [
            {
              path: "D:\\src",
              entries: [entry("D:\\src\\a.txt")],
              selection: ["D:\\src\\a.txt"],
              anchor: "D:\\src\\a.txt",
              cursor: "D:\\src\\a.txt",
              loading: false,
              error: null,
            },
          ],
          activePaneIndex: 0,
        },
        {
          id: "tab-dst",
          panes: [
            {
              path: "D:\\dst",
              entries: [],
              selection: [],
              anchor: null,
              cursor: null,
              loading: false,
              error: null,
            },
          ],
          activePaneIndex: 0,
        },
      ],
      activeId: "tab-src",
    });
    listDir.mockImplementation(async (path: string) =>
      path === "D:\\dst" ? [entry("D:\\dst\\a.txt")] : [],
    );
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().dropEntries(["D:\\src\\a.txt"], "D:\\dst", "move");

    const dst = useStore.getState().tabs[1]?.panes[0];
    expect(dst?.entries.map((item) => item.path)).toEqual(["D:\\dst\\a.txt"]);
    expect(useStore.getState().tabs[1]?.panes[0]?.selection).toEqual([]);
  });
});

describe("convertEntries", () => {
  it("converts, relists the source folder and returns the reply", async () => {
    seedTab({
      path: "C:\\pics",
      entries: [entry("C:\\pics\\a.png")],
      selection: ["C:\\pics\\a.png"],
    });
    convertFiles.mockResolvedValue({ converted: ["C:\\pics\\a.jpg"], failed: [] });

    const reply = await useStore
      .getState()
      .convertEntries(["C:\\pics\\a.png"], "jpg");

    expect(convertFiles).toHaveBeenCalledExactlyOnceWith(
      ["C:\\pics\\a.png"],
      "jpg",
    );
    expect(reply).toEqual({ converted: ["C:\\pics\\a.jpg"], failed: [] });
    const calls = listDir.mock.calls.map((call) => call[0]);
    expect(calls).toContain("C:\\pics");
    expect(selectError(useStore.getState())).toBeNull();
  });

  it("keeps the successful files and surfaces a failed one on the pane", async () => {
    seedTab({ path: "C:\\pics", entries: [] });
    convertFiles.mockResolvedValue({
      converted: ["C:\\pics\\a.webp"],
      failed: [
        { path: "C:\\pics\\b.png", error: "не удалось прочитать изображение" },
      ],
    });

    const reply = await useStore
      .getState()
      .convertEntries(["C:\\pics\\a.png", "C:\\pics\\b.png"], "webp");

    expect(reply?.converted).toEqual(["C:\\pics\\a.webp"]);
    expect(selectError(useStore.getState())).toContain(
      "не удалось прочитать изображение",
    );
    expect(selectError(useStore.getState())).toContain(
      "Не удалось конвертировать",
    );
  });

  it("reports a whole-batch failure and skips relisting", async () => {
    seedTab({ path: "C:\\pics", entries: [] });
    convertFiles.mockRejectedValue(new Error("backend down"));

    const reply = await useStore
      .getState()
      .convertEntries(["C:\\pics\\a.png"], "png");

    expect(reply).toBeNull();
    expect(selectError(useStore.getState())).toContain("backend down");
    expect(listDir).not.toHaveBeenCalled();
  });

  it("does nothing for an empty batch", async () => {
    seedTab({ path: "C:\\pics", entries: [] });

    await expect(
      useStore.getState().convertEntries([], "jpg"),
    ).resolves.toBeNull();
    expect(convertFiles).not.toHaveBeenCalled();
  });
});

describe("hidden files toggle", () => {
  it("setShowHidden only changes the flag without relisting", () => {
    useStore.getState().setShowHidden(true);

    expect(useStore.getState().showHidden).toBe(true);
    expect(listDir).not.toHaveBeenCalled();
  });

  it("setFolderView remembers grid per folder and drops list defaults", () => {
    useStore.getState().setFolderView("C:\\Pictures\\", "grid");
    expect(useStore.getState().folderViews).toEqual({ "c:\\pictures": "grid" });

    useStore.getState().setFolderView("c:\\pictures", "grid");
    expect(useStore.getState().folderViews).toEqual({ "c:\\pictures": "grid" });

    useStore.getState().setFolderView("C:\\Pictures", "list");
    expect(useStore.getState().folderViews).toEqual({});

    useStore.getState().setFolderView("", "grid");
    expect(useStore.getState().folderViews).toEqual({});
    expect(listDir).not.toHaveBeenCalled();
  });

  it("toggleHidden relists the active tab with showHidden and clears selection", async () => {
    seedTab({
      path: "C:\\a",
      entries: [entry("C:\\a\\visible.txt")],
      selection: ["C:\\a\\visible.txt"],
      anchor: "C:\\a\\visible.txt",
      cursor: "C:\\a\\visible.txt",
    });
    listDir.mockResolvedValue([
      entry("C:\\a\\visible.txt"),
      entry("C:\\a\\.hidden"),
    ]);

    useStore.getState().toggleHidden();

    expect(useStore.getState().showHidden).toBe(true);
    expect(listDir).toHaveBeenCalledExactlyOnceWith("C:\\a", {
      showHidden: true,
      sort: "name",
      descending: false,
    });
    await vi.waitFor(() =>
      expect(useStore.getState().tabs[0]?.panes[0]?.entries).toHaveLength(2),
    );
    expect(selectSelection(useStore.getState())).toEqual([]);

    useStore.getState().toggleHidden();
    expect(listDir).toHaveBeenLastCalledWith("C:\\a", {
      showHidden: false,
      sort: "name",
      descending: false,
    });
  });
});

describe("sort", () => {
  it("defaults to name ascending and passes the sort to listDir", async () => {
    listDir.mockResolvedValue([entry("C:\\a\\x.txt")]);

    await useStore.getState().openTab("C:\\a");

    expect(listDir).toHaveBeenCalledExactlyOnceWith("C:\\a", {
      showHidden: false,
      sort: "name",
      descending: false,
    });
  });

  it("toggleSort advances the sort and relists the active tab", async () => {
    seedTab({
      path: "C:\\a",
      entries: [entry("C:\\a\\small.txt"), entry("C:\\a\\big.txt")],
      selection: ["C:\\a\\small.txt"],
      anchor: "C:\\a\\small.txt",
      cursor: "C:\\a\\small.txt",
    });

    useStore.getState().toggleSort("size");

    expect(useStore.getState().sort).toEqual({ key: "size", descending: true });
    expect(listDir).toHaveBeenCalledWith("C:\\a", { showHidden: false, sort: "size", descending: true });
    await vi.waitFor(() =>
      expect(useStore.getState().tabs[0]?.panes[0]?.entries).toEqual([]),
    );
    // Relisting for a new order keeps what the user had selected.
    expect(useStore.getState().tabs[0]?.panes[0]?.selection).toEqual(["C:\\a\\small.txt"]);
  });

  it("setSort replaces the sort without relisting until the next load", () => {
    seedTab({ path: "C:\\a", entries: [] });

    useStore.getState().setSort({ key: "modified", descending: true });

    expect(useStore.getState().sort).toEqual({ key: "modified", descending: true });
    expect(listDir).not.toHaveBeenCalled();
  });
});

describe("opJob", () => {
  it("reports queue position and byte ticks while a paste runs", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({
      clipboard: { mode: "copy", paths: ["C:\\src\\a.txt", "C:\\src\\b.txt"] },
    });
    let hooks: OpsHooks | undefined;
    let settle: (statuses: OpStatus[]) => void = () => {};
    runOps.mockImplementationOnce((_kind, _srcs, _dst, next) => {
      hooks = next;
      return new Promise<OpStatus[]>((resolve) => {
        settle = resolve;
      });
    });

    const running = useStore.getState().paste();
    expect(useStore.getState().opJob).toMatchObject({
      kind: "copy",
      permanent: false,
      index: 1,
      count: 2,
      name: "a.txt",
      path: "C:\\src\\a.txt",
      bytesDone: 0,
      bytesTotal: null,
      opId: null,
      cancelling: false,
      state: "running",
    });

    hooks?.onItemStart?.(11, 2, 2, "C:\\src\\b.txt");
    expect(useStore.getState().opJob).toMatchObject({
      opId: 11,
      index: 2,
      count: 2,
      name: "b.txt",
      path: "C:\\src\\b.txt",
    });

    hooks?.onProgress?.({ bytesDone: 5, bytesTotal: 20, current: "C:\\src\\b.txt" });
    expect(useStore.getState().opJob).toMatchObject({ bytesDone: 5, bytesTotal: 20 });

    settle(["done", "done"]);
    await running;
    expect(useStore.getState().opJob).toMatchObject({ state: "done", opId: 11 });
  });

  it("marks a cancelled queue and keeps the cut clipboard", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "cut", paths: ["C:\\src\\a.txt"] } });
    runOps.mockResolvedValueOnce(["cancelled"]);

    await useStore.getState().paste();

    expect(useStore.getState().opJob).toMatchObject({ state: "cancelled" });
    expect(useStore.getState().clipboard).toEqual({
      mode: "cut",
      paths: ["C:\\src\\a.txt"],
    });
  });

  it("cancelOpJob asks the backend once to stop the running transfer", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\src\\big.mkv"] } });
    let hooks: OpsHooks | undefined;
    let settle: (statuses: OpStatus[]) => void = () => {};
    runOps.mockImplementationOnce((_kind, _srcs, _dst, next) => {
      hooks = next;
      return new Promise<OpStatus[]>((resolve) => {
        settle = resolve;
      });
    });
    const running = useStore.getState().paste();
    hooks?.onItemStart?.(42, 1, 1, "C:\\src\\big.mkv");

    useStore.getState().cancelOpJob();

    expect(useStore.getState().opJob).toMatchObject({ cancelling: true, opId: 42 });
    expect(cancelOp).toHaveBeenCalledExactlyOnceWith(42);

    // A second click while cancelling does not ask again.
    useStore.getState().cancelOpJob();
    expect(cancelOp).toHaveBeenCalledTimes(1);

    settle(["cancelled"]);
    await running;
    expect(useStore.getState().opJob).toMatchObject({
      state: "cancelled",
      cancelling: false,
    });
  });

  it("deletePaths reports each item and surfaces failures", async () => {
    let itemStart: DeleteHooks["onItemStart"];
    let fail: (error: Error) => void = () => {};
    deleteEntries.mockImplementationOnce((_paths, _permanent, next) => {
      itemStart = next?.onItemStart;
      return new Promise<void>((_resolve, reject) => {
        fail = reject;
      });
    });

    const deleting = useStore.getState().deletePaths(
      ["C:\\a\\one.txt", "C:\\a\\two.txt"],
      true,
    );
    expect(useStore.getState().opJob).toMatchObject({
      kind: "delete",
      permanent: true,
      index: 1,
      count: 2,
      name: "one.txt",
      path: "C:\\a\\one.txt",
      opId: null,
      state: "running",
    });

    itemStart?.(2, 2, "C:\\a\\two.txt");
    expect(useStore.getState().opJob).toMatchObject({
      index: 2,
      name: "two.txt",
      path: "C:\\a\\two.txt",
    });

    fail(new Error("locked"));
    await expect(deleting).rejects.toThrow("locked");
    expect(useStore.getState().opJob).toMatchObject({
      state: "error",
      error: expect.stringContaining("locked"),
    });
  });

  it("deletePaths finishes done and ignores empty lists", async () => {
    await useStore.getState().deletePaths([], false);
    expect(deleteEntries).not.toHaveBeenCalled();

    await useStore.getState().deletePaths(["C:\\a\\one.txt"], false);

    expect(deleteEntries).toHaveBeenCalledExactlyOnceWith(
      ["C:\\a\\one.txt"],
      false,
      expect.any(Object),
    );
    expect(useStore.getState().opJob).toMatchObject({
      kind: "delete",
      permanent: false,
      state: "done",
      count: 1,
      name: "one.txt",
    });
  });

  it("hides the finished job after showing its outcome", async () => {
    vi.useFakeTimers();
    try {
      await useStore.getState().deletePaths(["C:\\a\\one.txt"], false);
      expect(useStore.getState().opJob).not.toBeNull();

      await vi.advanceTimersByTimeAsync(900);

      expect(useStore.getState().opJob).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("setError", () => {
  it("lands on the active pane", () => {
    seedTab();

    useStore.getState().setError("boom");

    expect(selectError(useStore.getState())).toBe("boom");
  });

  it("is dropped without an active tab", () => {
    useStore.getState().setError("boom");

    expect(selectError(useStore.getState())).toBeNull();
  });
});

describe("metaVersion", () => {
  it("starts at zero", () => {
    expect(useStore.getState().metaVersion).toBe(0);
  });

  it("increments on every bumpMetaVersion call", () => {
    useStore.getState().bumpMetaVersion();
    useStore.getState().bumpMetaVersion();

    expect(useStore.getState().metaVersion).toBe(2);
  });
});

describe("splitToggle", () => {
  it("opens a second pane on the active pane's path and lists it", async () => {
    await useStore.getState().openTab("C:\\a");
    listDir.mockResolvedValue([entry("C:\\a\\y.txt")]);

    useStore.getState().splitToggle();

    await until(() => onlyTab().panes.length === 2);
    const tab = onlyTab();
    expect(tab.panes[1]?.path).toBe("C:\\a");
    expect(tab.panes[1]?.entries.map((e) => e.path)).toEqual(["C:\\a\\y.txt"]);
    // Focus stays on the pane the user was working in.
    expect(tab.activePaneIndex).toBe(0);
  });

  it("closes the second pane, keeps the first intact and refocuses it", async () => {
    listDir.mockResolvedValue([entry("C:\\a\\x.txt")]);
    await useStore.getState().openTab("C:\\a");
    useStore.getState().splitToggle();
    await until(() => onlyTab().panes.length === 2);
    useStore.getState().focusPane(1);
    patchActivePane({ selection: ["C:\\a\\x.txt"], cursor: "C:\\a\\x.txt", anchor: "C:\\a\\x.txt" });

    useStore.getState().splitToggle();

    const tab = onlyTab();
    expect(tab.panes).toHaveLength(1);
    expect(tab.activePaneIndex).toBe(0);
    expect(tab.panes[0]?.entries.map((e) => e.path)).toEqual(["C:\\a\\x.txt"]);
    expect(tab.panes[0]?.selection).toEqual([]);
  });

  it("is a no-op without an active tab", () => {
    useStore.getState().splitToggle();

    expect(useStore.getState().tabs).toEqual([]);
  });
});

describe("focusPane", () => {
  it("redirects selection actions to the focused pane", async () => {
    await useStore.getState().openTab("C:\\a");
    useStore.getState().splitToggle();
    await until(() => onlyTab().panes.length === 2);
    useStore.getState().focusPane(1);
    patchActivePane({ entries: [entry("p1"), entry("p2")] });

    useStore.getState().selectNext();

    const tab = onlyTab();
    expect(tab.panes[1]?.selection).toEqual(["p1"]);
    expect(tab.panes[0]?.selection).toEqual([]);
  });

  it("ignores focusing a pane that does not exist", async () => {
    await useStore.getState().openTab("C:\\a");

    useStore.getState().focusPane(1);

    expect(onlyTab().activePaneIndex).toBe(0);
  });
});

describe("split navigation", () => {
  it("navigation acts on the active pane only", async () => {
    await useStore.getState().openTab("C:\\a\\b");
    useStore.getState().splitToggle();
    await until(() => onlyTab().panes.length === 2);
    useStore.getState().focusPane(1);

    await useStore.getState().goUp();

    const tab = onlyTab();
    expect(tab.panes[1]?.path).toBe("C:\\a");
    expect(tab.panes[0]?.path).toBe("C:\\a\\b");
  });

  it("paste inserts into the active pane's directory", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.getState().splitToggle();
    await until(() => onlyTab().panes.length === 2);
    useStore.getState().focusPane(1);
    patchActivePane({ path: "C:\\other" });
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\src\\a.txt"] } });
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().paste();

    expect(runOps).toHaveBeenCalledExactlyOnceWith(
      "copy",
      ["C:\\src\\a.txt"],
      "C:\\other",
      expect.any(Object),
    );
  });
});

describe("home tab", () => {
  it("openTab on the cleanup page opens a page tab without listing anything", async () => {
    listDir.mockClear();

    await useStore.getState().openTab(CLEANUP_PATH);

    expect(listDir).not.toHaveBeenCalled();
    const state = useStore.getState();
    expect(tabPath(onlyTab())).toBe(CLEANUP_PATH);
    expect(selectEntries(state)).toEqual([]);
  });

  it("openTab('') opens the dashboard without listing anything", async () => {
    useStore.setState({ tabs: [], activeId: null });
    listDir.mockClear();

    await useStore.getState().openTab("");

    expect(listDir).not.toHaveBeenCalled();
    const state = useStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(tabPath(state.tabs[0]!)).toBe("");
    expect(selectEntries(state)).toEqual([]);
  });

  it("loadDir('') returns an existing listing tab to the dashboard", async () => {
    listDir.mockResolvedValueOnce([entry("C:\\a\\x.txt")]);
    await useStore.getState().openTab("C:\\a");
    expect(selectEntries(useStore.getState())).toHaveLength(1);

    listDir.mockClear();
    await useStore.getState().loadDir("");

    expect(listDir).not.toHaveBeenCalled();
    expect(tabPath(useStore.getState().tabs[0]!)).toBe("");
    expect(selectEntries(useStore.getState())).toEqual([]);
  });
});

describe("home tab reuse", () => {
  it("repeated openTab('') keeps a single home tab", async () => {
    useStore.setState({ tabs: [], activeId: null });
    await useStore.getState().openTab("");
    await useStore.getState().openTab("");
    expect(useStore.getState().tabs).toHaveLength(1);
  });

  it("navigating a home tab to a drive turns it into that folder", async () => {
    useStore.setState({ tabs: [], activeId: null });
    listDir.mockResolvedValueOnce([]);
    await useStore.getState().openTab("");
    await useStore.getState().loadDir("C:\\");
    expect(useStore.getState().tabs).toHaveLength(1);
    expect(tabPath(useStore.getState().tabs[0]!)).toBe("C:\\");
  });
});

describe("navigating with no tabs", () => {
  it("loadDir opens a tab for the path when every tab was closed", async () => {
    useStore.setState({ tabs: [], activeId: null });
    listDir.mockClear();
    listDir.mockResolvedValueOnce([entry("C:\\x.txt")]);

    await useStore.getState().loadDir("C:\\");

    expect(listDir).toHaveBeenCalledExactlyOnceWith("C:\\", { showHidden: false, sort: "name", descending: false });
    const state = useStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(tabPath(state.tabs[0]!)).toBe("C:\\");
    expect(selectEntries(state)).toHaveLength(1);
    expect(state.activeId).toBe(state.tabs[0]!.id);
  });

  it("loadDir('') with no tabs opens the home tab", async () => {
    useStore.setState({ tabs: [], activeId: null });
    listDir.mockClear();

    await useStore.getState().loadDir("");

    expect(listDir).not.toHaveBeenCalled();
    const state = useStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(tabPath(state.tabs[0]!)).toBe("");
  });
});

describe("navigation history", () => {
  it("walks back and forward through visited folders", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().loadDir("C:\\b");
    await useStore.getState().loadDir("C:\\c");

    expect(tabPath(onlyTab())).toBe("C:\\c");

    await useStore.getState().goBack();
    expect(tabPath(onlyTab())).toBe("C:\\b");
    await useStore.getState().goBack();
    expect(tabPath(onlyTab())).toBe("C:\\a");
    // Nothing older: back is a no-op.
    await useStore.getState().goBack();
    expect(tabPath(onlyTab())).toBe("C:\\a");

    await useStore.getState().goForward();
    expect(tabPath(onlyTab())).toBe("C:\\b");
    await useStore.getState().goForward();
    expect(tabPath(onlyTab())).toBe("C:\\c");
    await useStore.getState().goForward();
    expect(tabPath(onlyTab())).toBe("C:\\c");
  });

  it("a new navigation drops the forward branch", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().loadDir("C:\\b");
    await useStore.getState().goBack();
    await useStore.getState().loadDir("D:\\other");
    await useStore.getState().goForward();

    expect(tabPath(onlyTab())).toBe("D:\\other");
    expect(onlyTab().historyForward ?? []).toEqual([]);
  });

  it("refreshing the same folder does not add history entries", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().loadDir("C:\\a");
    await useStore.getState().loadDir("C:\\a");

    expect(onlyTab().historyBack ?? []).toEqual([]);
  });

  it("the home dashboard takes part in history", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().loadDir("");
    await useStore.getState().goBack();

    expect(tabPath(onlyTab())).toBe("C:\\a");
    await useStore.getState().goForward();
    expect(tabPath(onlyTab())).toBe("");
  });
});

describe("requestDirSizes", () => {
  it("fetches missing folder sizes once and merges them into the store", async () => {
    dirSizes.mockResolvedValue({ "C:\\a": 300 });
    useStore.setState({ folderSizes: { "C:\\known": 10 } });

    useStore.getState().requestDirSizes(["C:\\known", "C:\\a"]);
    // A duplicate request while the first one is in flight is ignored.
    useStore.getState().requestDirSizes(["C:\\a"]);

    await vi.waitFor(() =>
      expect(useStore.getState().folderSizes["C:\\a"]).toBe(300),
    );
    expect(dirSizes).toHaveBeenCalledExactlyOnceWith(["C:\\a"], false);
    expect(useStore.getState().folderSizes).toEqual({
      "C:\\known": 10,
      "C:\\a": 300,
    });

    // Already known: no second call.
    useStore.getState().requestDirSizes(["C:\\a"]);
    expect(dirSizes).toHaveBeenCalledTimes(1);
  });

  it("logs a failure and allows retrying the same path later", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    dirSizes.mockRejectedValueOnce(new Error("boom"));
    useStore.getState().requestDirSizes(["C:\\b"]);
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalled());

    dirSizes.mockResolvedValueOnce({ "C:\\b": 5 });
    useStore.getState().requestDirSizes(["C:\\b"]);
    await vi.waitFor(() =>
      expect(useStore.getState().folderSizes["C:\\b"]).toBe(5),
    );
    errorSpy.mockRestore();
  });

  it("invalidateDirSizes refreshes cached ancestors with fresh=true", async () => {
    useStore.setState({
      folderSizes: { "C:\\root": 100, "C:\\root\\sub": 40, "D:\\other": 7 },
    });
    dirSizes.mockResolvedValue({ "C:\\root": 150, "C:\\root\\sub": 90 });

    useStore.getState().invalidateDirSizes(["C:\\root\\sub\\deep"]);

    // The deep folder itself is not cached; its cached ancestors are.
    expect(dirSizes).toHaveBeenCalledExactlyOnceWith(
      ["C:\\root\\sub", "C:\\root"],
      true,
    );
    await vi.waitFor(() =>
      expect(useStore.getState().folderSizes["C:\\root"]).toBe(150),
    );
    expect(useStore.getState().folderSizes["C:\\root\\sub"]).toBe(90);
    expect(useStore.getState().folderSizes["D:\\other"]).toBe(7);
  });

  it("does nothing when none of the invalidated ancestors is cached", async () => {
    useStore.setState({ folderSizes: {} });
    useStore.getState().invalidateDirSizes(["C:\\unknown"]);
    expect(dirSizes).not.toHaveBeenCalled();
  });

  it("a fresh request supersedes an older in-flight answer", async () => {
    let resolveOld: (value: Record<string, number>) => void = () => {};
    dirSizes.mockImplementationOnce(
      () =>
        new Promise<Record<string, number>>((resolve) => {
          resolveOld = resolve;
        }),
    );
    useStore.getState().requestDirSizes(["C:\\x"]);
    dirSizes.mockResolvedValueOnce({ "C:\\x": 50 });
    useStore.setState({ folderSizes: { "C:\\x": 10 } });

    useStore.getState().requestDirSizes(["C:\\x"], true);
    await vi.waitFor(() =>
      expect(useStore.getState().folderSizes["C:\\x"]).toBe(50),
    );

    resolveOld({ "C:\\x": 10 });
    await Promise.resolve();
    await Promise.resolve();
    expect(useStore.getState().folderSizes["C:\\x"]).toBe(50);
  });
});

describe("quick name filter", () => {
  it("narrows visible entries case-insensitively and clears selection", () => {
    seedTab({
      path: "C:\\a",
      entries: [
        entry("C:\\a\\Report.txt"),
        entry("C:\\a\\notes.log"),
        entry("C:\\a\\report-old.md"),
      ],
      selection: ["C:\\a\\notes.log"],
      anchor: "C:\\a\\notes.log",
      cursor: "C:\\a\\notes.log",
      filter: "",
    });

    useStore.getState().setFilter("REPORT");

    const pane = useStore.getState().tabs[0]?.panes[0]!;
    expect(visibleEntries(pane).map((item) => item.name)).toEqual([
      "Report.txt",
      "report-old.md",
    ]);
    expect(pane.selection).toEqual([]);
    expect(pane.cursor).toBeNull();
  });

  it("keyboard navigation and select-all only touch visible entries", () => {
    seedTab({
      path: "C:\\a",
      entries: [
        entry("C:\\a\\alpha.txt"),
        entry("C:\\a\\beta.log"),
        entry("C:\\a\\gamma.txt"),
      ],
      filter: ".txt",
    });

    useStore.getState().selectNext();
    expect(selectSelection(useStore.getState())).toEqual(["C:\\a\\alpha.txt"]);
    useStore.getState().selectNext();
    // beta.log is filtered out, so the cursor jumps straight to gamma.txt.
    expect(selectSelection(useStore.getState())).toEqual(["C:\\a\\gamma.txt"]);

    useStore.getState().selectAll();
    expect(selectSelection(useStore.getState())).toEqual([
      "C:\\a\\alpha.txt",
      "C:\\a\\gamma.txt",
    ]);
  });

  it("clearing the filter shows every entry again", () => {
    seedTab({
      path: "C:\\a",
      entries: [entry("C:\\a\\one.txt"), entry("C:\\a\\two.txt")],
      filter: "one",
    });
    useStore.getState().setFilter("");
    const pane = useStore.getState().tabs[0]?.panes[0]!;
    expect(visibleEntries(pane)).toHaveLength(2);
  });

  it("navigating to another folder resets the filter", async () => {
    seedTab({
      path: "C:\\a",
      entries: [entry("C:\\a\\one.txt")],
      filter: "one",
    });
    listDir.mockResolvedValue([entry("C:\\b\\two.txt")]);

    await useStore.getState().loadDir("C:\\b");

    const pane = useStore.getState().tabs[0]?.panes[0]!;
    expect(pane.filter).toBe("");
    expect(visibleEntries(pane).map((item) => item.name)).toEqual(["two.txt"]);
  });
});
