import { beforeEach, describe, expect, it, vi } from "vitest";

import { useStore } from "./store";
import type { Entry } from "../fs/api";

vi.mock("../fs/api", () => ({
  listDir: vi.fn(),
}));

const { listDir } = vi.mocked(await import("../fs/api"));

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
  useStore.setState({
    tabs: [],
    activeId: null,
    entries: [],
    selection: null,
    loading: false,
    error: null,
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
