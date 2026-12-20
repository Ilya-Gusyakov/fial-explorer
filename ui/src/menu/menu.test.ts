import { describe, expect, it, vi } from "vitest";

import {
  buildBackgroundMenu,
  buildEntryMenu,
  placeMenu,
  type MenuItem,
} from "./menu";

function actions(items: MenuItem[]): Array<Extract<MenuItem, { kind: "action" }>> {
  return items.filter(
    (item): item is Extract<MenuItem, { kind: "action" }> => item.kind === "action",
  );
}

function byId(items: MenuItem[], id: string) {
  const found = actions(items).find((item) => item.id === id);
  expect(found, `no menu item ${id}`).toBeDefined();
  return found!;
}

describe("placeMenu", () => {
  it("keeps the menu at the cursor when it fits", () => {
    expect(placeMenu(100, 100, 220, 300, 1200, 800)).toEqual({ x: 100, y: 100 });
  });

  it("flips left and up when the menu overflows the viewport", () => {
    expect(placeMenu(1100, 700, 220, 300, 1200, 800)).toEqual({ x: 880, y: 496 });
  });

  it("clamps to the margin when flipping would leave the viewport", () => {
    expect(placeMenu(10, 10, 220, 300, 1200, 800)).toEqual({ x: 10, y: 10 });
    expect(placeMenu(150, 50, 300, 300, 400, 800)).toEqual({ x: 4, y: 50 });
  });
});

describe("buildEntryMenu", () => {
  const handlers = {
    onOpen: vi.fn(),
    onOpenTab: vi.fn(),
    onOpenWindow: vi.fn(),
    onCopy: vi.fn(),
    onCut: vi.fn(),
    onCopyPath: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onDeletePermanent: vi.fn(),
    onProperties: vi.fn(),
    onReveal: vi.fn(),
    onShellMenu: vi.fn(),
  };

  it("offers the tab and new-window actions for folders only", () => {
    const dir = buildEntryMenu({ isDir: true, ...handlers });
    const file = buildEntryMenu({ isDir: false, ...handlers });
    expect(actions(dir).map((item) => item.id)).toContain("openTab");
    expect(actions(dir).map((item) => item.id)).toContain("openWindow");
    expect(actions(file).map((item) => item.id)).not.toContain("openTab");
    expect(actions(file).map((item) => item.id)).not.toContain("openWindow");
    byId(dir, "openWindow").run();
    expect(handlers.onOpenWindow).toHaveBeenCalledTimes(1);
  });

  it("runs the handler of the chosen item", () => {
    const items = buildEntryMenu({ isDir: false, ...handlers });
    byId(items, "properties").run();
    expect(handlers.onProperties).toHaveBeenCalledTimes(1);
    byId(items, "shellMenu").run();
    expect(handlers.onShellMenu).toHaveBeenCalledTimes(1);
  });

  it("marks permanent delete as dangerous and carries keymap hints", () => {
    const items = buildEntryMenu({
      isDir: false,
      hints: { rename: "F3", removePermanent: "Ctrl+Del" },
      ...handlers,
    });
    expect(byId(items, "deletePermanent").danger).toBe(true);
    expect(byId(items, "rename").hint).toBe("F3");
    expect(byId(items, "deletePermanent").hint).toBe("Ctrl+Del");
    expect(byId(items, "delete").hint).toBe("Delete");
  });

  it("hides single-target actions when several entries are selected", () => {
    const items = buildEntryMenu({ isDir: false, multiple: true, ...handlers });
    const ids = actions(items).map((item) => item.id);
    expect(ids).toEqual(
      expect.arrayContaining(["copy", "cut", "copyPath", "delete", "deletePermanent"]),
    );
    expect(ids).not.toContain("open");
    expect(ids).not.toContain("openTab");
    expect(ids).not.toContain("openWindow");
    expect(ids).not.toContain("rename");
    expect(ids).not.toContain("properties");
    expect(ids).not.toContain("reveal");
    // The native shell menu works for several selected items too.
    expect(ids).toContain("shellMenu");
    // No empty groups left behind: first and last items are actions.
    expect(items[0]?.kind).toBe("action");
    expect(items[items.length - 1]?.kind).toBe("action");
  });

  it("separates the groups of actions", () => {
    const items = buildEntryMenu({ isDir: false, ...handlers });
    expect(items[0]?.kind).toBe("action");
    expect(items.some((item) => item.kind === "separator")).toBe(true);
    expect(items[items.length - 1]?.kind).toBe("action");
  });
});

describe("buildBackgroundMenu", () => {
  const handlers = {
    onNewFolder: vi.fn(),
    onPaste: vi.fn(),
    onRefresh: vi.fn(),
    onOpenWindow: vi.fn(),
    onCopyPath: vi.fn(),
    onProperties: vi.fn(),
    onReveal: vi.fn(),
    onShellMenu: vi.fn(),
  };

  it("disables paste when the clipboard is empty", () => {
    const empty = buildBackgroundMenu({ canPaste: false, ...handlers });
    const filled = buildBackgroundMenu({ canPaste: true, ...handlers });
    expect(byId(empty, "paste").disabled).toBe(true);
    expect(byId(filled, "paste").disabled).toBe(false);
  });

  it("offers new folder and the shell fallback", () => {
    const items = buildBackgroundMenu({ canPaste: false, ...handlers });
    byId(items, "newFolder").run();
    expect(handlers.onNewFolder).toHaveBeenCalledTimes(1);
    byId(items, "openWindow").run();
    expect(handlers.onOpenWindow).toHaveBeenCalledTimes(1);
    byId(items, "shellMenu").run();
    expect(handlers.onShellMenu).toHaveBeenCalledTimes(1);
    expect(byId(items, "paste").hint).toBe("Ctrl+V");
  });
});
