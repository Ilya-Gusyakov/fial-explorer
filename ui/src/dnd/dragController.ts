// Pointer-based drag and drop controller.
//
// Tauri's native drop handler is enabled so files can be dragged INTO the
// window from Explorer/desktop (tauri://drag-enter/over/drop/leave); on
// Windows that handler conflicts with HTML5 drag-and-drop, so internal drags
// use pointer events and drop zones marked with `data-drop-dir` attributes:
// folder rows, list backgrounds, tabs and sidebar items.
//
// Dragging a row out of the window hands the selection to the native OLE drag
// source (`fx_start_drag`), so it can be dropped on Explorer, the desktop and
// other apps. Alt+drag opens the format conversion ring at the cursor.

import { useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";

import { convertTargets, startFileDrag } from "../fs/api";
import { useStore } from "../state/store";
import { donutCenter, sliceAt, type Point } from "./donut";
import { canDropInto, transferMode, type TransferMode } from "./transfer";

export interface DragBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DragGhostView {
  x: number;
  y: number;
  title: string;
  count: number;
}

export interface DonutView {
  paths: string[];
  targets: string[] | null;
  center: Point;
  hover: number;
}

export interface DragView {
  /** Accent frame around the hovered drop zone. */
  box: DragBox | null;
  /** Action hint: «Переместить в …» / «Копировать в …». */
  hint: string | null;
  /** Badge following the cursor for internal drags. */
  ghost: DragGhostView | null;
  /** Alt-drag conversion ring. */
  donut: DonutView | null;
  cursor: Point | null;
  /** True while an OS drag from another application is over the window. */
  external: boolean;
}

const EMPTY_VIEW: DragView = {
  box: null,
  hint: null,
  ghost: null,
  donut: null,
  cursor: null,
  external: false,
};

let view: DragView = EMPTY_VIEW;
const listeners = new Set<() => void>();

function setView(next: DragView): void {
  view = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getDragView(): DragView {
  return view;
}

export function useDragView(): DragView {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => view,
    () => view,
  );
}

interface HoverState {
  element: HTMLElement;
  dir: string;
  pane: number | null;
  open: boolean;
  mode: TransferMode;
  hint: string;
  box: DragBox;
}

interface BaseSession {
  paths: string[];
  hover: HoverState | null;
  hoverTimer: number;
  hoverKey: string | null;
  lastX: number;
  lastY: number;
}

interface InternalSession extends BaseSession {
  kind: "internal";
  title: string;
  count: number;
  pointerId: number;
  mods: { ctrl: boolean; shift: boolean; alt: boolean };
  donut: DonutView | null;
  donutCache: Map<string, string[]>;
  donutPending: Set<string>;
}

interface ExternalSession extends BaseSession {
  kind: "external";
}

let session: InternalSession | ExternalSession | null = null;

let convertHandler: ((paths: string[], target: string) => void) | null = null;

export function setConvertHandler(
  handler: ((paths: string[], target: string) => void) | null,
): void {
  convertHandler = handler;
}

/** Display label of a drop directory: its last path segment (or the root). */
export function dirLabel(dir: string): string {
  const trimmed = dir.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]+/);
  const last = parts[parts.length - 1];
  return last !== undefined && last !== "" ? last : dir;
}

function clearHoverTimer(base: BaseSession): void {
  if (base.hoverTimer !== 0) {
    window.clearTimeout(base.hoverTimer);
    base.hoverTimer = 0;
  }
  base.hoverKey = null;
}

function resolveHover(
  x: number,
  y: number,
  paths: string[],
  mods: { ctrl: boolean; shift: boolean },
  forcedMode?: TransferMode,
): HoverState | null {
  const element = document.elementFromPoint(x, y);
  if (!(element instanceof Element)) {
    return null;
  }
  const zone = element.closest<HTMLElement>("[data-drop-dir]");
  if (zone === null) {
    return null;
  }
  const dir = zone.dataset.dropDir ?? "";
  if (!canDropInto(paths, dir)) {
    return null;
  }
  const rect = zone.getBoundingClientRect();
  const mode = forcedMode ?? transferMode(paths, dir, mods.ctrl, mods.shift);
  const paneRaw = zone.dataset.dropPane;
  const paneValue = paneRaw !== undefined && paneRaw !== "" ? Number(paneRaw) : Number.NaN;
  return {
    element: zone,
    dir,
    pane: Number.isFinite(paneValue) ? paneValue : null,
    open: zone.dataset.dropOpen === "1",
    mode,
    hint: `${mode === "copy" ? "Копировать" : "Переместить"} в «${dirLabel(dir)}»`,
    box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
  };
}

function setHover(base: BaseSession, hover: HoverState | null): void {
  const previous = base.hover;
  const sameTarget =
    previous === null || hover === null
      ? previous === hover
      : previous.element === hover.element && previous.dir === hover.dir;
  if (sameTarget) {
    if (previous !== null && hover !== null) {
      previous.box = hover.box;
      previous.mode = hover.mode;
      previous.hint = hover.hint;
    }
    return;
  }
  clearHoverTimer(base);
  base.hover = hover;
  if (hover !== null && hover.open && hover.pane !== null) {
    const current = base;
    const { dir, pane } = hover;
    base.hoverKey = `${dir}\u0000${pane}`;
    base.hoverTimer = window.setTimeout(() => {
      current.hoverTimer = 0;
      current.hoverKey = null;
      if (session !== current) {
        return;
      }
      current.hover = null;
      void useStore.getState().loadDir(dir, pane === 1 ? 1 : 0);
    }, 650);
  }
}

function refreshView(): void {
  const current = session;
  if (current === null) {
    setView(EMPTY_VIEW);
    return;
  }
  const cursor = { x: current.lastX, y: current.lastY };
  if (current.kind === "external") {
    const hover = current.hover;
    setView({
      box: hover?.box ?? null,
      hint: hover?.hint ?? null,
      ghost: null,
      donut: null,
      cursor,
      external: true,
    });
    return;
  }
  if (current.donut !== null) {
    setView({
      box: null,
      hint: null,
      ghost: null,
      donut: current.donut,
      cursor,
      external: false,
    });
    return;
  }
  const hover = current.hover;
  setView({
    box: hover?.box ?? null,
    hint: hover?.hint ?? null,
    ghost: { x: current.lastX, y: current.lastY, title: current.title, count: current.count },
    donut: null,
    cursor,
    external: false,
  });
}

// A drag ends with a click event on some target; swallow it so the drop does
// not also select or open a row.
let swallowClicksUntil = 0;
function swallow(event: MouseEvent): void {
  if (performance.now() <= swallowClicksUntil) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("click", swallow, true);
  window.addEventListener("dblclick", swallow, true);
}
function suppressClicks(): void {
  swallowClicksUntil = performance.now() + 200;
}

function removeInternalListeners(): void {
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerCancel);
  window.removeEventListener("pointerout", onPointerOut);
  document.removeEventListener("pointerleave", onPointerLeave, true);
  window.removeEventListener("keydown", onKeyChange, true);
  window.removeEventListener("keyup", onKeyChange, true);
}

function installInternalListeners(): void {
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
  window.addEventListener("pointerout", onPointerOut);
  document.addEventListener("pointerleave", onPointerLeave, true);
  window.addEventListener("keydown", onKeyChange, true);
  window.addEventListener("keyup", onKeyChange, true);
}

function endSession(): void {
  if (session !== null) {
    clearHoverTimer(session);
  }
  session = null;
  if (typeof window !== "undefined") {
    removeInternalListeners();
  }
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.dragActive;
  }
  setView(EMPTY_VIEW);
}

function requestTargets(current: InternalSession, key: string): void {
  if (current.donutCache.has(key) || current.donutPending.has(key)) {
    return;
  }
  current.donutPending.add(key);
  convertTargets(current.paths)
    .then((targets) => {
      current.donutCache.set(key, targets);
    })
    .catch((error: unknown) => {
      console.error("fx_convert_targets failed", error);
      current.donutCache.set(key, []);
    })
    .finally(() => {
      current.donutPending.delete(key);
      if (
        session === current &&
        current.donut !== null &&
        current.donut.paths.join("\u0000") === key &&
        current.donut.targets === null
      ) {
        const targets = current.donutCache.get(key) ?? [];
        current.donut = {
          ...current.donut,
          targets,
          hover: sliceAt(current.lastX, current.lastY, current.donut.center, targets.length),
        };
        refreshView();
      }
    });
}

function openDonut(current: InternalSession, x: number, y: number): void {
  const key = current.paths.join("\u0000");
  const cached = current.donutCache.get(key) ?? null;
  const center = donutCenter(x, y, window.innerWidth, window.innerHeight);
  const hover = cached === null ? -1 : sliceAt(x, y, center, cached.length);
  current.donut = { paths: current.paths, targets: cached, center, hover };
  requestTargets(current, key);
}

function updateDonut(current: InternalSession, x: number, y: number): void {
  if (current.donut === null) {
    openDonut(current, x, y);
    return;
  }
  const targets = current.donut.targets;
  if (targets !== null) {
    const hover = sliceAt(x, y, current.donut.center, targets.length);
    if (hover !== current.donut.hover) {
      current.donut = { ...current.donut, hover };
    }
  }
}

function moveInternal(current: InternalSession, x: number, y: number): void {
  current.lastX = x;
  current.lastY = y;
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
    startNativeDrag(current);
    return;
  }
  if (current.donut !== null || current.mods.alt) {
    updateDonut(current, x, y);
    setHover(current, null);
    refreshView();
    return;
  }
  setHover(current, resolveHover(x, y, current.paths, current.mods));
  refreshView();
}

function startNativeDrag(current: InternalSession): void {
  const paths = current.paths;
  endSession();
  suppressClicks();
  void startFileDrag(paths).catch((error: unknown) => {
    console.error("fx_start_drag failed", error);
  });
}

function onPointerMove(event: PointerEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal" || event.pointerId !== current.pointerId) {
    return;
  }
  event.preventDefault();
  current.mods = { ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey };
  moveInternal(current, event.clientX, event.clientY);
}

function onPointerUp(event: PointerEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal" || event.pointerId !== current.pointerId) {
    return;
  }
  finishInternal(event.clientX, event.clientY, {
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
  });
}

function onPointerCancel(event: PointerEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal" || event.pointerId !== current.pointerId) {
    return;
  }
  endSession();
}

function onPointerOut(event: PointerEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal" || event.pointerId !== current.pointerId) {
    return;
  }
  if (event.relatedTarget !== null) {
    return;
  }
  startNativeDrag(current);
}

function onPointerLeave(event: PointerEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal" || event.pointerId !== current.pointerId) {
    return;
  }
  // The capture listener also sees pointerleave of inner elements (a span
  // inside the dragged row); only a leave with no related target means the
  // pointer actually exited the window.
  if (event.relatedTarget !== null) {
    return;
  }
  startNativeDrag(current);
}

function onKeyChange(event: KeyboardEvent): void {
  const current = session;
  if (current === null || current.kind !== "internal") {
    return;
  }
  if (event.key === "Escape" && event.type === "keydown") {
    event.preventDefault();
    event.stopPropagation();
    endSession();
    suppressClicks();
    return;
  }
  if (event.key !== "Control" && event.key !== "Shift" && event.key !== "Alt") {
    return;
  }
  const down = event.type === "keydown";
  const mods = { ...current.mods };
  if (event.key === "Control") {
    mods.ctrl = down;
  } else if (event.key === "Shift") {
    mods.shift = down;
  } else {
    mods.alt = down;
  }
  current.mods = mods;
  if (!mods.alt && current.donut !== null) {
    current.donut = null;
  }
  moveInternal(current, current.lastX, current.lastY);
}

function finishInternal(
  x: number,
  y: number,
  mods: { ctrl: boolean; shift: boolean; alt: boolean },
): void {
  const current = session;
  if (current === null || current.kind !== "internal") {
    return;
  }
  const paths = current.paths;
  const donut = current.donut;
  let convertTarget: string | null = null;
  let dropDir: string | null = null;
  let dropMode: TransferMode = "copy";
  if (donut !== null) {
    const targets = donut.targets;
    if (targets !== null && targets.length > 0) {
      const index = sliceAt(x, y, donut.center, targets.length);
      convertTarget = targets[index] ?? null;
    }
  } else {
    const hover = resolveHover(x, y, paths, mods);
    if (hover !== null) {
      dropDir = hover.dir;
      dropMode = hover.mode;
    }
  }
  endSession();
  suppressClicks();
  if (convertTarget !== null) {
    convertHandler?.(paths, convertTarget);
  } else if (dropDir !== null) {
    void useStore.getState().dropEntries(paths, dropDir, dropMode);
  }
}

export interface RowDragOptions {
  path: string;
  name: string;
  /** Paths to drag when the row is part of the current selection. */
  paths: string[];
  selected: boolean;
}

/** Arms a pointer drag from a file row; the drag starts after a 6px move. */
export function beginRowPointerDrag(
  event: ReactPointerEvent,
  options: RowDragOptions,
): void {
  if (event.button !== 0) {
    return;
  }
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("input, textarea, [contenteditable='true'], .row-rename") !== null
  ) {
    return;
  }
  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let armed = true;
  const cleanup = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  const onMove = (move: PointerEvent): void => {
    if (!armed || move.pointerId !== pointerId) {
      return;
    }
    if (Math.hypot(move.clientX - startX, move.clientY - startY) < 6) {
      return;
    }
    armed = false;
    cleanup();
    if (!options.selected) {
      useStore.getState().select(options.path);
    }
    const paths = options.selected ? options.paths : [options.path];
    if (session !== null) {
      endSession();
    }
    const next: InternalSession = {
      kind: "internal",
      paths,
      title: options.name,
      count: paths.length,
      pointerId,
      mods: { ctrl: move.ctrlKey, shift: move.shiftKey, alt: move.altKey },
      lastX: move.clientX,
      lastY: move.clientY,
      hover: null,
      hoverTimer: 0,
      hoverKey: null,
      donut: null,
      donutCache: new Map(),
      donutPending: new Set(),
    };
    session = next;
    document.documentElement.dataset.dragActive = "1";
    installInternalListeners();
    moveInternal(next, move.clientX, move.clientY);
  };
  const onUp = (up: PointerEvent): void => {
    if (up.pointerId !== pointerId) {
      return;
    }
    armed = false;
    cleanup();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

/** Native drag from another application entered the webview. */
export function externalDragEnter(paths: string[], x: number, y: number): void {
  if (session !== null) {
    endSession();
  }
  const next: ExternalSession = {
    kind: "external",
    paths,
    hover: null,
    hoverTimer: 0,
    hoverKey: null,
    lastX: x,
    lastY: y,
  };
  session = next;
  setHover(next, resolveHover(x, y, paths, { ctrl: false, shift: false }, "copy"));
  refreshView();
}

/** Native drag moved over the webview. */
export function externalDragOver(x: number, y: number): void {
  const current = session;
  if (current === null || current.kind !== "external") {
    return;
  }
  current.lastX = x;
  current.lastY = y;
  setHover(current, resolveHover(x, y, current.paths, { ctrl: false, shift: false }, "copy"));
  refreshView();
}

/** Native drag was dropped: copy files into the zone under the cursor. */
export function externalDragDrop(paths: string[], x: number, y: number): void {
  const current = session;
  const activePaths = paths.length > 0 ? paths : current?.kind === "external" ? current.paths : [];
  const hover = resolveHover(x, y, activePaths, { ctrl: false, shift: false }, "copy");
  endSession();
  if (hover !== null) {
    void useStore.getState().dropEntries(activePaths, hover.dir, "copy");
  }
}

/** Native drag left the webview or was cancelled. */
export function externalDragLeave(): void {
  if (session?.kind === "external") {
    endSession();
  }
}
