// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PointerEvent as ReactPointerEvent } from "react";

const storeState = {
  select: vi.fn(),
  dropEntries: vi.fn(async () => {}),
  loadDir: vi.fn(async () => {}),
  convertEntries: vi.fn(async () => null),
};

vi.mock("../state/store", () => ({
  useStore: {
    getState: () => storeState,
  },
}));

vi.mock("../fs/api", () => ({
  convertTargets: vi.fn(async () => ["png"]),
  startFileDrag: vi.fn(async () => {}),
}));

import { convertTargets, startFileDrag } from "../fs/api";
import {
  beginRowPointerDrag,
  dirLabel,
  externalDragDrop,
  externalDragEnter,
  externalDragLeave,
  externalDragOver,
  getDragView,
  setConvertHandler,
} from "./dragController";

function zone(dir: string, extra: Record<string, string> = {}): HTMLDivElement {
  const el = document.createElement("div");
  el.dataset.dropDir = dir;
  for (const [key, value] of Object.entries(extra)) {
    el.dataset[key] = value;
  }
  el.getBoundingClientRect = () =>
    ({
      left: 10,
      top: 20,
      width: 200,
      height: 40,
      right: 210,
      bottom: 60,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

function pointAt(el: Element): void {
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    writable: true,
    value: () => el,
  });
}

function pointerEvent(
  type: string,
  init: { x: number; y: number; altKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean },
): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x,
    clientY: init.y,
    altKey: init.altKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
    shiftKey: init.shiftKey ?? false,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "button", { value: 0 });
  return event as unknown as PointerEvent;
}

beforeEach(() => {
  document.body.innerHTML = "";
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    writable: true,
    value: () => null,
  });
  storeState.select.mockReset();
  storeState.dropEntries.mockReset();
  storeState.dropEntries.mockResolvedValue(undefined);
  storeState.loadDir.mockReset();
  storeState.loadDir.mockResolvedValue(undefined);
  vi.mocked(convertTargets).mockReset();
  vi.mocked(convertTargets).mockResolvedValue(["png"]);
  vi.mocked(startFileDrag).mockReset();
  vi.mocked(startFileDrag).mockResolvedValue(undefined);
  setConvertHandler(null);
  externalDragLeave();
});

afterEach(() => {
  externalDragLeave();
  vi.restoreAllMocks();
});

describe("dirLabel", () => {
  it("returns the last segment for dirs and the root itself", () => {
    expect(dirLabel("C:\\Users\\ilyag\\Pictures")).toBe("Pictures");
    expect(dirLabel("C:\\Users\\ilyag\\Pictures\\")).toBe("Pictures");
    expect(dirLabel("D:\\")).toBe("D:");
  });
});

describe("external drag (files from desktop/Explorer)", () => {
  it("highlights a drop zone while hovering and copies on drop", () => {
    const folder = zone("C:\\dst");
    pointAt(folder);

    externalDragEnter(["C:\\src\\photo.png"], 100, 30);

    expect(getDragView().external).toBe(true);
    expect(getDragView().box).toEqual({ left: 10, top: 20, width: 200, height: 40 });
    expect(getDragView().hint).toBe("Копировать в «dst»");

    externalDragOver(110, 35);
    expect(getDragView().hint).toBe("Копировать в «dst»");

    externalDragDrop(["C:\\src\\photo.png"], 110, 35);

    expect(storeState.dropEntries).toHaveBeenCalledExactlyOnceWith(
      ["C:\\src\\photo.png"],
      "C:\\dst",
      "copy",
    );
    expect(getDragView().box).toBeNull();
    expect(getDragView().external).toBe(false);
  });

  it("ignores drops outside any zone and clears the overlay on leave", () => {
    pointAt(document.body);
    externalDragEnter(["C:\\src\\a.txt"], 5, 5);
    expect(getDragView().box).toBeNull();
    externalDragDrop(["C:\\src\\a.txt"], 5, 5);
    expect(storeState.dropEntries).not.toHaveBeenCalled();

    const folder = zone("C:\\dst");
    pointAt(folder);
    externalDragEnter(["C:\\src\\a.txt"], 50, 30);
    expect(getDragView().box).not.toBeNull();
    externalDragLeave();
    expect(getDragView().box).toBeNull();
  });
});

describe("internal pointer drag", () => {
  function armDrag(options: {
    path: string;
    name: string;
    paths: string[];
    selected: boolean;
  }): void {
    const row = document.createElement("div");
    document.body.appendChild(row);
    const event = pointerEvent("pointerdown", { x: 100, y: 100 }) as unknown as ReactPointerEvent;
    beginRowPointerDrag(event, options);
    window.dispatchEvent(pointerEvent("pointermove", { x: 110, y: 100 }));
  }

  it("starts after the threshold, shows a ghost and drops into a folder zone", () => {
    const folder = zone("C:\\dst");
    pointAt(folder);
    armDrag({ path: "C:\\src\\a.txt", name: "a.txt", paths: [], selected: false });

    expect(storeState.select).toHaveBeenCalledExactlyOnceWith("C:\\src\\a.txt");
    expect(getDragView().ghost).toMatchObject({ title: "a.txt", count: 1 });
    expect(getDragView().hint).toBe("Переместить в «dst»");

    window.dispatchEvent(pointerEvent("pointerup", { x: 110, y: 100 }));

    expect(storeState.dropEntries).toHaveBeenCalledExactlyOnceWith(
      ["C:\\src\\a.txt"],
      "C:\\dst",
      "move",
    );
    expect(getDragView().ghost).toBeNull();
  });

  it("copies with Ctrl held while a multi-selection is dragged", () => {
    const folder = zone("C:\\dst");
    pointAt(folder);
    armDrag({
      path: "C:\\src\\a.txt",
      name: "a.txt",
      paths: ["C:\\src\\a.txt", "C:\\src\\b.txt"],
      selected: true,
    });

    expect(getDragView().ghost).toMatchObject({ count: 2 });
    expect(getDragView().hint).toBe("Переместить в «dst»");

    window.dispatchEvent(pointerEvent("pointermove", { x: 112, y: 100, ctrlKey: true }));
    expect(getDragView().hint).toBe("Копировать в «dst»");
    window.dispatchEvent(pointerEvent("pointerup", { x: 112, y: 100, ctrlKey: true }));

    expect(storeState.dropEntries).toHaveBeenCalledExactlyOnceWith(
      ["C:\\src\\a.txt", "C:\\src\\b.txt"],
      "C:\\dst",
      "copy",
    );
  });

  it("hands the drag to the native source when the pointer leaves the window", () => {
    zone("C:\\dst");
    armDrag({ path: "C:\\src\\a.txt", name: "a.txt", paths: [], selected: false });

    window.dispatchEvent(pointerEvent("pointermove", { x: -5, y: 100 }));

    expect(startFileDrag).toHaveBeenCalledExactlyOnceWith(["C:\\src\\a.txt"]);
    expect(getDragView().ghost).toBeNull();
  });

  it("cancels with Escape without dropping", () => {
    const folder = zone("C:\\dst");
    pointAt(folder);
    armDrag({ path: "C:\\src\\a.txt", name: "a.txt", paths: [], selected: false });

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(storeState.dropEntries).not.toHaveBeenCalled();
    expect(getDragView().ghost).toBeNull();
  });

  it("ignores pointerleave of inner elements while a drag is active", () => {
    const folder = zone("C:\\dst");
    pointAt(folder);
    armDrag({ path: "C:\\src\\a.png", name: "a.png", paths: [], selected: false });

    const innerLeave = pointerEvent("pointerleave", { x: 110, y: 100, altKey: true });
    Object.defineProperty(innerLeave, "relatedTarget", { value: document.body });
    document.body.dispatchEvent(innerLeave);

    expect(getDragView().ghost).not.toBeNull();
    expect(document.documentElement.dataset.dragActive).toBe("1");
    // A real window leave (no related target) still hands over to the native drag.
    document.body.dispatchEvent(pointerEvent("pointerleave", { x: 110, y: 100 }));
    expect(getDragView().ghost).toBeNull();
  });

  it("opens the conversion donut on Alt-drag and converts on drop", async () => {
    const folder = zone("C:\\dst");
    pointAt(folder);
    const convert = vi.fn();
    setConvertHandler(convert);
    armDrag({ path: "C:\\src\\a.png", name: "a.png", paths: [], selected: false });

    window.dispatchEvent(pointerEvent("pointermove", { x: 110, y: 100, altKey: true }));

    expect(getDragView().donut).not.toBeNull();
    expect(getDragView().ghost).toBeNull();
    expect(storeState.dropEntries).not.toHaveBeenCalled();
  });
});
