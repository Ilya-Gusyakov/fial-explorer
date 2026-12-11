import { beforeEach, describe, expect, it, vi } from "vitest";

import { useStore } from "./store";
import type { Entry } from "../fs/api";

vi.mock("../fs/api", () => ({
  listDir: vi.fn(),
}));

vi.mock("../fs/ops", () => ({
  runOps: vi.fn(),
  deleteEntries: vi.fn(),
  renameEntry: vi.fn(),
}));

const { listDir } = vi.mocked(await import("../fs/api"));
const { runOps, renameEntry } = vi.mocked(await import("../fs/ops"));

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

beforeEach(() => {
  listDir.mockReset();
  listDir.mockResolvedValue([]);
  runOps.mockReset();
  runOps.mockResolvedValue([]);
  renameEntry.mockReset();
  renameEntry.mockResolvedValue("");
  useStore.setState({
    tabs: [],
    activeId: null,
    entries: [],
    selection: null,
    loading: false,
    error: null,
    clipboard: null,
    activeOp: null,
  });
});

describe("openTab", () => {
  it("adds a tab, activates it and lists the directory", async () => {
    listDir.mockResolvedValue([entry("C:\\a\\x.txt")]);

    await useStore.getState().openTab("C:\\a");

    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(["C:\\a"]);
    expect(useStore.getState().activeId).not.toBeNull();
    expect(useStore.getState().entries.map((e) => e.path)).toEqual(["C:\\a\\x.txt"]);
    expect(useStore.getState().loading).toBe(false);
  });

  it("does not duplicate a tab for the same path", async () => {
    await useStore.getState().openTab("C:\\a");
    await useStore.getState().openTab("C:\\b");
    await useStore.getState().openTab("C:\\a");

    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(["C:\\a", "C:\\b"]);
    expect(useStore.getState().tabs.find((t) => t.path === "C:\\a")?.id).toBe(
      useStore.getState().activeId,
    );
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
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(["C:\\a"]);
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
    expect(useStore.getState().entries).toEqual([]);
    expect(useStore.getState().selection).toBeNull();
  });
});

describe("selection", () => {
  function seedEntries() {
    useStore.setState({ entries: [entry("x1"), entry("x2"), entry("x3")] });
  }

  it("selectNext starts at the first entry", () => {
    seedEntries();
    useStore.getState().selectNext();
    expect(useStore.getState().selection).toBe("x1");
  });

  it("selectPrev from nothing lands on the last entry", () => {
    seedEntries();
    useStore.getState().selectPrev();
    expect(useStore.getState().selection).toBe("x3");
  });

  it("clamps at both ends", () => {
    seedEntries();
    useStore.setState({ selection: "x3" });
    useStore.getState().selectNext();
    expect(useStore.getState().selection).toBe("x3");
    useStore.setState({ selection: "x1" });
    useStore.getState().selectPrev();
    expect(useStore.getState().selection).toBe("x1");
  });

  it("stays null for an empty listing", () => {
    useStore.getState().selectNext();
    expect(useStore.getState().selection).toBeNull();
  });
});

describe("navigation", () => {
  it("activateEntry opens directories", async () => {
    await useStore.getState().openTab("C:\\a");
    listDir.mockResolvedValue([]);

    await useStore.getState().activateEntry(entry("C:\\a\\sub", "dir"));

    expect(listDir).toHaveBeenCalledWith("C:\\a\\sub");
    expect(useStore.getState().tabs[0]?.path).toBe("C:\\a\\sub");
  });

  it("activateEntry ignores plain files", async () => {
    await useStore.getState().openTab("C:\\a");
    const calls = listDir.mock.calls.length;

    await useStore.getState().activateEntry(entry("C:\\a\\x.txt", "file"));

    expect(listDir.mock.calls.length).toBe(calls);
  });

  it("goUp walks to the parent directory", async () => {
    await useStore.getState().openTab("C:\\a\\b");
    listDir.mockResolvedValue([]);

    await useStore.getState().goUp();

    expect(listDir).toHaveBeenLastCalledWith("C:\\a");
    expect(useStore.getState().tabs[0]?.path).toBe("C:\\a");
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

    expect(useStore.getState().error).toContain("boom");
    expect(useStore.getState().loading).toBe(false);
  });
});

describe("clipboard", () => {
  it("copySelection remembers the selection as copy", () => {
    useStore.setState({ selection: "C:\\a\\x.txt" });

    useStore.getState().copySelection();

    expect(useStore.getState().clipboard).toEqual({
      mode: "copy",
      paths: ["C:\\a\\x.txt"],
    });
  });

  it("cutSelection remembers the selection as cut", () => {
    useStore.setState({ selection: "C:\\a\\x.txt" });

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
    );
    expect(useStore.getState().clipboard).toEqual({
      mode: "copy",
      paths: ["C:\\src\\a.txt", "C:\\src\\b.txt"],
    });
    expect(useStore.getState().activeOp).toBeNull();
    expect(listDir).toHaveBeenLastCalledWith("C:\\dst");
  });

  it("paste with cut clears the clipboard after success", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "cut", paths: ["C:\\src\\a.txt"] } });
    runOps.mockResolvedValue(["done"]);

    await useStore.getState().paste();

    expect(runOps).toHaveBeenCalledExactlyOnceWith("move", ["C:\\src\\a.txt"], "C:\\dst");
    expect(useStore.getState().clipboard).toBeNull();
  });

  it("paste refuses to drop a folder into itself without touching the API", async () => {
    await useStore.getState().openTab("C:\\a");
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\a"] } });

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
    expect(useStore.getState().error).toContain("самой себя");
  });

  it("paste refuses to drop a folder into its own subtree", async () => {
    await useStore.getState().openTab("C:\\a\\sub");
    useStore.setState({ clipboard: { mode: "cut", paths: ["C:\\a"] } });

    await useStore.getState().paste();

    expect(runOps).not.toHaveBeenCalled();
    expect(useStore.getState().error).toContain("самой себя");
  });

  it("reports paste failures through error and clears the operation", async () => {
    await useStore.getState().openTab("C:\\dst");
    useStore.setState({ clipboard: { mode: "copy", paths: ["C:\\src\\a.txt"] } });
    runOps.mockRejectedValue(new Error("disk full"));

    await useStore.getState().paste();

    expect(useStore.getState().error).toContain("disk full");
    expect(useStore.getState().activeOp).toBeNull();
  });
});

describe("renameSelection", () => {
  it("renames the selection and reloads the listing", async () => {
    await useStore.getState().openTab("C:\\a");
    useStore.setState({ selection: "C:\\a\\old.txt" });
    renameEntry.mockResolvedValue("C:\\a\\new.txt");

    await useStore.getState().renameSelection("new.txt");

    expect(renameEntry).toHaveBeenCalledExactlyOnceWith("C:\\a\\old.txt", "new.txt");
    expect(listDir).toHaveBeenLastCalledWith("C:\\a");
  });

  it("does nothing without a selection", async () => {
    await useStore.getState().openTab("C:\\a");

    await useStore.getState().renameSelection("new.txt");

    expect(renameEntry).not.toHaveBeenCalled();
  });

  it("reports failures through error", async () => {
    await useStore.getState().openTab("C:\\a");
    useStore.setState({ selection: "C:\\a\\old.txt" });
    renameEntry.mockRejectedValue(new Error("invalid name"));

    await useStore.getState().renameSelection("");

    expect(useStore.getState().error).toContain("invalid name");
  });
});

describe("activeOp", () => {
  it("tracks and clears the running operation", () => {
    useStore
      .getState()
      .setOpProgress({ opId: 3, bytesDone: 1, bytesTotal: 2, current: "f1" });

    expect(useStore.getState().activeOp).toEqual({
      opId: 3,
      bytesDone: 1,
      bytesTotal: 2,
      current: "f1",
    });

    useStore.getState().setOpProgress(null);

    expect(useStore.getState().activeOp).toBeNull();
  });
});
