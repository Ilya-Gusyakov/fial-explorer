import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  DRAG_MIME,
  clearDragPayload,
  getDragPayload,
  setDragPayload,
} from "../dnd/drag";
import {
  canDropInto,
  transferMode,
  type TransferMode,
} from "../dnd/transfer";
import { formatDate, formatSize } from "../format";
import {
  fileIcons,
  getEntryMetaBulk,
  type Entry,
  type SortKey,
} from "../fs/api";
import { fileIconKind } from "../icons/fileIcon";
import { colorToken, isFolderColor } from "../meta/meta";
import type { SortState } from "../state/sort";
import { useStore } from "../state/store";
import { bandIndexes, edgeScrollDir } from "../state/band";
import { FileIcon } from "./FileIcon";

interface FileListProps {
  entries: Entry[];
  /** Directory this list shows: drop target for the list background. */
  dirPath: string;
  selection: string[];
  /** Keyboard focus row (Ctrl+arrows move it without changing selection). */
  cursor: string | null;
  /** This pane is the active one; typing starts the quick filter only here. */
  active?: boolean;
  /** Quick name filter (the `entries` prop is already narrowed by it). */
  filter?: string;
  onFilterChange?: (filter: string) => void;
  /** Row being renamed inline: its name cell turns into an input. */
  renamingPath?: string | null;
  onRenameSubmit?: (path: string, newName: string) => void;
  onRenameCancel?: () => void;
  /** Active sort shown by the column headers. */
  sort: SortState;
  onSort: (key: SortKey) => void;
  /** Dragging over a folder row for a while opens it (spring-loaded folders). */
  onOpenFolder?: (path: string) => void;
  onActivate: (entry: Entry) => void;
  /** Plain click: replaces the selection with this row. */
  onSelect: (path: string) => void;
  /** Ctrl/Cmd-click: adds or removes the row. */
  onToggleSelect: (path: string) => void;
  /** Shift-click: selects the range from the anchor to this row. */
  onSelectRange: (path: string) => void;
  /** Rubber-band selection: replaces the selection with these paths. */
  onSelectPaths: (paths: string[]) => void;
  /** Click on the empty area: clears the selection. */
  onClearSelection: () => void;
  /** Dropped entries: transfer into a folder (row, tab or pane background). */
  onDropEntries?: (paths: string[], dst: string, mode: TransferMode) => void;
  /** Right-click on a row: the row gets selected first, then this fires with
   * the cursor position. */
  onContextMenuEntry?: (entry: Entry, x: number, y: number) => void;
  /** Right-click on the empty area (or the header) of the list. */
  onContextMenuBackground?: (x: number, y: number) => void;
}

interface Band {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface BandDrag {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  base: string[];
  moved: boolean;
  lastKey: string;
}

/** Row height comes from the theme token so themes stay in charge of density. */
function useRowHeight(): number {
  return useMemo(() => {
    if (typeof window === "undefined") {
      return 28;
    }
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--fx-row-h")
      .trim();
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 28;
  }, []);
}

export function FileList({
  entries,
  dirPath,
  selection,
  cursor,
  active = true,
  filter = "",
  onFilterChange,
  renamingPath = null,
  onRenameSubmit,
  onRenameCancel,
  sort,
  onSort,
  onOpenFolder,
  onActivate,
  onSelect,
  onToggleSelect,
  onSelectRange,
  onSelectPaths,
  onClearSelection,
  onDropEntries,
  onContextMenuEntry,
  onContextMenuBackground,
}: FileListProps) {
  // Drag-and-drop: the dragged row path highlighted as a folder target, and
  // whether the list background (the current directory) is the target.
  const [dropPath, setDropPath] = useState<string | null>(null);
  const [listDrop, setListDrop] = useState(false);
  const rowHeight = useRowHeight();
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const selectedSet = useMemo(() => new Set(selection), [selection]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 20,
  });
  // The band hit-test reads the latest entries/selection without re-binding
  // window listeners on every store update.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const rowHeightRef = useRef(rowHeight);
  rowHeightRef.current = rowHeight;
  const onOpenFolderRef = useRef(onOpenFolder);
  onOpenFolderRef.current = onOpenFolder;
  // Auto-scroll loop while the band pointer sits near the list edge, and the
  // spring-loaded folder timer while dragging entries over a folder row.
  const autoScrollRef = useRef<{ dir: -1 | 0 | 1; frame: number }>({ dir: 0, frame: 0 });
  const hoverOpenRef = useRef<{ path: string | null; timer: number }>({
    path: null,
    timer: 0,
  });

  // Metadata of the visible rows only: the virtualizer already knows which
  // indices are on screen, so every scroll/listing change re-queries just that
  // page (no cache on v1, repeated queries are allowed by the plan). Failures
  // are console-only — the dots are decoration, the list must not break when
  // the meta backend is absent.
  const [colors, setColors] = useState<Record<string, string | null>>({});
  // A meta write (color, note, tags) elsewhere bumps this nonce; the effect
  // below re-queries the visible rows so the dots update without a rescroll.
  const metaVersion = useStore((state) => state.metaVersion);

  // Shell application icons for "generic" files of the visible rows. Vector
  // types (folders, executables, libraries, ...) never hit the shell. The
  // backend keeps a cache, so repeated scroll queries are cheap; the icons
  // are decoration and failures stay console-only.
  const [icons, setIcons] = useState<Record<string, string | null>>({});
  // Folder sizes live in the store: the size column reads them and the App
  // uses them to order folders when the list is sorted by size.
  const folderSizes = useStore((state) => state.folderSizes);
  const requestDirSizes = useStore((state) => state.requestDirSizes);
  // Rows that appeared with the current listing fade in one after another.
  const [cascade, setCascade] = useState<Record<string, number>>({});
  const previousPathsRef = useRef<Set<string>>(new Set());
  // Quick filter: focus flag and a helper handle for the pill input.
  const [filterFocused, setFilterFocused] = useState(false);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const wantFilterFocusRef = useRef(false);

  const visiblePaths: string[] = [];
  const visibleShellPaths: string[] = [];
  const visibleDirPaths: string[] = [];
  const seen = new Set<string>();
  for (const item of virtualizer.getVirtualItems()) {
    const entry = entries[item.index];
    if (entry === undefined || seen.has(entry.path)) {
      continue;
    }
    seen.add(entry.path);
    visiblePaths.push(entry.path);
    if (entry.kind === "dir") {
      visibleDirPaths.push(entry.path);
    } else if (fileIconKind(entry.name) === "generic") {
      visibleShellPaths.push(entry.path);
    }
  }
  // A string key keeps the effect from re-running on every render's new array.
  const visibleKey = visiblePaths.join("\u0000");
  const shellKey = visibleShellPaths.join("\u0000");
  // Folder sizes needed now: when sorted by size every folder of the listing
  // (so the order is complete), otherwise only the visible folder rows.
  const sizeDirs =
    sort.key === "size"
      ? entries.filter((entry) => entry.kind === "dir").map((entry) => entry.path)
      : visibleDirPaths;
  const sizeDirsKey = sizeDirs.join("\u0000");

  // Cascade entrance: paths that were not in the previous listing get a
  // staggered opacity fade (capped so long folders never crawl).
  useEffect(() => {
    const currentPaths = new Set(entries.map((entry) => entry.path));
    const fresh = entries.filter((entry) => !previousPathsRef.current.has(entry.path));
    previousPathsRef.current = currentPaths;
    if (fresh.length === 0) {
      return;
    }
    const next: Record<string, number> = {};
    fresh.forEach((entry, index) => {
      next[entry.path] = Math.min(index, 14) * 16;
    });
    setCascade(next);
  }, [entries]);

  // Keyboard navigation glides the focused row into view.
  useEffect(() => {
    if (cursor === null) {
      return;
    }
    const index = entries.findIndex((entry) => entry.path === cursor);
    if (index === -1) {
      return;
    }
    virtualizer.scrollToIndex(index, { align: "auto", behavior: "smooth" });
  }, [cursor, entries, virtualizer]);

  // Folder sizes for the folder rows that matter right now.
  useEffect(() => {
    if (sizeDirsKey === "") {
      return;
    }
    requestDirSizes(sizeDirsKey.split("\u0000"));
  }, [sizeDirsKey, requestDirSizes]);

  // Typing a printable character while this pane is active and no text field
  // has focus starts the quick filter with that character.
  useEffect(() => {
    if (!active || onFilterChange === undefined) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key.length !== 1) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, [contenteditable='true']") !== null
      ) {
        return;
      }
      if (
        document.querySelector(
          ".ctx-menu, .palette, .dialog__overlay, .settings__overlay, .plugin-review__overlay",
        ) !== null
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      wantFilterFocusRef.current = true;
      onFilterChange(event.key);
      setFilterFocused(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, onFilterChange]);

  // Focus the filter input once it has been opened by typing.
  useEffect(() => {
    if (!filterFocused || !wantFilterFocusRef.current) {
      return;
    }
    wantFilterFocusRef.current = false;
    const input = filterInputRef.current;
    if (input !== null) {
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }
  }, [filterFocused]);

  useEffect(() => {
    if (shellKey === "") {
      return;
    }
    let cancelled = false;
    fileIcons(shellKey.split("\u0000"))
      .then((map) => {
        if (!cancelled) {
          setIcons((previous) => ({ ...previous, ...map }));
        }
      })
      .catch((err) => {
        console.error("fx_file_icons failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [shellKey]);

  useEffect(() => {
    if (visibleKey === "") {
      return;
    }
    const paths = visibleKey.split("\u0000");
    let cancelled = false;
    getEntryMetaBulk(paths)
      .then((bulk) => {
        if (!cancelled) {
          const next: Record<string, string | null> = {};
          for (const [p, meta] of Object.entries(bulk)) {
            next[p] = meta.color;
          }
          setColors(next);
        }
      })
      .catch((err) => {
        console.error("fx_meta_get_many failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [visibleKey, metaVersion]);

  // Rubber-band selection: starts on the empty area, paints a rectangle and
  // selects every row whose vertical span it crosses.
  const [band, setBand] = useState<Band | null>(null);
  const dragRef = useRef<BandDrag | null>(null);
  const onPointerMoveRef = useRef<(event: PointerEvent) => void>(() => {});
  const onPointerUpRef = useRef<(event: PointerEvent) => void>(() => {});

  const applyBand = useCallback(
    (drag: BandDrag): void => {
      const inner = innerRef.current;
      if (inner === null) {
        return;
      }
      const rect = inner.getBoundingClientRect();
      const top = Math.min(drag.y0, drag.y1) - rect.top;
      const bottom = Math.max(drag.y0, drag.y1) - rect.top;
      const list = entriesRef.current;
      const hit = bandIndexes(top, bottom, rowHeightRef.current, list.length)
        .map((index) => list[index]?.path)
        .filter((path): path is string => path !== undefined);
      const present = new Set(drag.base);
      const merged = [...drag.base, ...hit.filter((path) => !present.has(path))];
      const key = merged.join("\u0000");
      if (key === drag.lastKey) {
        return;
      }
      drag.lastKey = key;
      onSelectPaths(merged);
    },
    [onSelectPaths],
  );
  const applyBandRef = useRef(applyBand);
  applyBandRef.current = applyBand;

  function stopAutoScroll(): void {
    autoScrollRef.current.dir = 0;
    if (autoScrollRef.current.frame !== 0) {
      cancelAnimationFrame(autoScrollRef.current.frame);
      autoScrollRef.current.frame = 0;
    }
  }

  function startAutoScroll(): void {
    const state = autoScrollRef.current;
    if (state.frame !== 0) {
      return;
    }
    const step = (): void => {
      const current = autoScrollRef.current;
      const drag = dragRef.current;
      if (current.dir === 0 || drag === null) {
        current.frame = 0;
        return;
      }
      const body = scrollRef.current;
      if (body !== null) {
        const before = body.scrollTop;
        const max = Math.max(0, body.scrollHeight - body.clientHeight);
        body.scrollTop = Math.min(max, Math.max(0, before + current.dir * 18));
        if (body.scrollTop !== before) {
          applyBandRef.current(drag);
        }
      }
      current.frame = requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
  }

  function updateAutoScroll(dir: -1 | 0 | 1): void {
    autoScrollRef.current.dir = dir;
    if (dir !== 0) {
      startAutoScroll();
    } else if (autoScrollRef.current.frame !== 0) {
      cancelAnimationFrame(autoScrollRef.current.frame);
      autoScrollRef.current.frame = 0;
    }
  }

  function clearHoverOpen(): void {
    if (hoverOpenRef.current.timer !== 0) {
      window.clearTimeout(hoverOpenRef.current.timer);
      hoverOpenRef.current.timer = 0;
    }
    hoverOpenRef.current.path = null;
  }

  /** Hovering a folder while dragging entries opens it after a short pause. */
  function scheduleHoverOpen(path: string): void {
    if (onOpenFolderRef.current === undefined) {
      return;
    }
    if (hoverOpenRef.current.path === path) {
      return;
    }
    clearHoverOpen();
    hoverOpenRef.current.path = path;
    hoverOpenRef.current.timer = window.setTimeout(() => {
      hoverOpenRef.current.timer = 0;
      hoverOpenRef.current.path = null;
      onOpenFolderRef.current?.(path);
    }, 650);
  }

  onPointerMoveRef.current = (event: PointerEvent): void => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    drag.x1 = event.clientX;
    drag.y1 = event.clientY;
    if (!drag.moved) {
      if (Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) < 4) {
        return;
      }
      drag.moved = true;
    }
    const left = Math.min(drag.x0, drag.x1);
    const top = Math.min(drag.y0, drag.y1);
    setBand({
      left,
      top,
      width: Math.abs(drag.x1 - drag.x0),
      height: Math.abs(drag.y1 - drag.y0),
    });
    applyBand(drag);
    const body = scrollRef.current;
    if (body !== null) {
      const rect = body.getBoundingClientRect();
      updateAutoScroll(edgeScrollDir(event.clientY, rect.top, rect.bottom));
    }
  };

  onPointerUpRef.current = (event: PointerEvent): void => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    dragRef.current = null;
    stopAutoScroll();
    setBand(null);
    window.removeEventListener("pointermove", handleWindowPointerMove);
    window.removeEventListener("pointerup", handleWindowPointerUp);
    window.removeEventListener("pointercancel", handleWindowPointerUp);
    if (!drag.moved) {
      // A plain click on the empty area clears the selection.
      if (!event.ctrlKey && !event.metaKey) {
        onClearSelection();
      }
      return;
    }
    applyBand(drag);
  };

  function handleWindowPointerMove(event: PointerEvent): void {
    onPointerMoveRef.current(event);
  }

  function handleWindowPointerUp(event: PointerEvent): void {
    onPointerUpRef.current(event);
  }

  // Stop listening if the list unmounts mid-drag.
  useEffect(() => {
    return () => {
      dragRef.current = null;
      stopAutoScroll();
      clearHoverOpen();
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerUp);
    };
  }, []);

  function startBand(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".row") != null) {
      return;
    }
    // Do not start on the scrollbar itself.
    const body = event.currentTarget;
    if (event.clientX >= body.getBoundingClientRect().right - 10 && body.scrollHeight > body.clientHeight) {
      return;
    }
    const withBase = event.ctrlKey || event.metaKey;
    dragRef.current = {
      x0: event.clientX,
      y0: event.clientY,
      x1: event.clientX,
      y1: event.clientY,
      base: withBase ? [...selectionRef.current] : [],
      moved: false,
      lastKey: withBase ? selectionRef.current.join("\u0000") : "\u0001",
    };
    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerUp);
  }

  function rowClick(event: ReactMouseEvent, entry: Entry): void {
    if (event.shiftKey) {
      onSelectRange(entry.path);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      onToggleSelect(entry.path);
      return;
    }
    onSelect(entry.path);
  }

  return (
    <div
      className={listDrop ? "file-list drop-target" : "file-list"}
      role="listbox"
      aria-label="Файлы"
      aria-multiselectable="true"
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenuBackground?.(event.clientX, event.clientY);
      }}
      onDragOver={(event) => {
        const payload = getDragPayload();
        if (payload === null || !canDropInto(payload.paths, dirPath)) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = transferMode(
          payload.paths,
          dirPath,
          event.ctrlKey,
          event.shiftKey,
        );
        if (!listDrop) {
          setListDrop(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setListDrop(false);
        clearHoverOpen();
      }}
      onDrop={(event) => {
        event.preventDefault();
        const payload = getDragPayload();
        setListDrop(false);
        setDropPath(null);
        clearHoverOpen();
        clearDragPayload();
        if (payload === null || !canDropInto(payload.paths, dirPath)) {
          return;
        }
        const mode = transferMode(
          payload.paths,
          dirPath,
          event.ctrlKey,
          event.shiftKey,
        );
        onDropEntries?.(payload.paths, dirPath, mode);
      }}
    >
      {(filterFocused || filter !== "") && onFilterChange !== undefined && (
        <div
          className={
            filterFocused ? "file-list__filter focused" : "file-list__filter"
          }
        >
          <svg
            className="file-list__filter-icon"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <path
              d="M2.5 3.5h11L9.5 8.6V13l-3-1.6V8.6L2.5 3.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          <input
            ref={filterInputRef}
            className="file-list__filter-input"
            value={filter}
            placeholder="Фильтр по имени…"
            spellCheck={false}
            aria-label="Фильтр по имени"
            onFocus={() => setFilterFocused(true)}
            onBlur={() => setFilterFocused(false)}
            onChange={(event) => onFilterChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onFilterChange("");
                setFilterFocused(false);
                filterInputRef.current?.blur();
              } else if (event.key === "Enter") {
                event.preventDefault();
                setFilterFocused(false);
                filterInputRef.current?.blur();
              }
            }}
          />
          {filter !== "" && (
            <button
              type="button"
              className="file-list__filter-clear"
              aria-label="Очистить фильтр"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onFilterChange("");
                filterInputRef.current?.focus();
              }}
            >
              ×
            </button>
          )}
        </div>
      )}
      <div className="file-list__head">
        {(
          [
            ["name", "Имя"],
            ["size", "Размер"],
            ["modified", "Изменён"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`col-sort col-${key === "modified" ? "date" : key}${sort.key === key ? " active" : ""}`}
            aria-label={`Сортировать: ${label}`}
            onClick={() => onSort(key)}
          >
            {label}
            {sort.key === key ? (sort.descending ? " ↓" : " ↑") : ""}
          </button>
        ))}
      </div>
      <div className="file-list__body" ref={scrollRef} onPointerDown={startBand}>
        <div
          ref={innerRef}
          style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative" }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const entry = entries[item.index];
            if (entry === undefined) {
              return null;
            }
            const selected = selectedSet.has(entry.path);
            const color = colors[entry.path];
            const isDropTarget = entry.kind === "dir" && dropPath === entry.path;
            const showCursor = !selected && cursor === entry.path;
            const isRenaming = renamingPath === entry.path;
            const cascadeDelay = cascade[entry.path];
            return (
              <div
                key={entry.path}
                role="option"
                aria-selected={selected}
                className={
                  (selected ? "row selected" : "row") +
                  (showCursor ? " cursor" : "") +
                  (isDropTarget ? " drop-target" : "") +
                  (isRenaming ? " renaming" : "") +
                  (entry.hidden ? " row--hidden" : "") +
                  (cascadeDelay !== undefined ? " row--enter" : "")
                }
                draggable={!isRenaming}
                onAnimationEnd={() => {
                  if (cascade[entry.path] === undefined) {
                    return;
                  }
                  setCascade((previous) => {
                    if (!(entry.path in previous)) {
                      return previous;
                    }
                    const next = { ...previous };
                    delete next[entry.path];
                    return next;
                  });
                }}
                onDragStart={(event) => {
                  const paths = selectedSet.has(entry.path)
                    ? [...selection]
                    : [entry.path];
                  if (!selectedSet.has(entry.path)) {
                    onSelect(entry.path);
                  }
                  setDragPayload({ paths });
                  event.dataTransfer.effectAllowed = "copyMove";
                  event.dataTransfer.setData(DRAG_MIME, JSON.stringify(paths));
                }}
                onDragEnd={() => {
                  clearDragPayload();
                  clearHoverOpen();
                  setDropPath(null);
                  setListDrop(false);
                }}
                onDragOver={(event) => {
                  if (entry.kind !== "dir") {
                    return;
                  }
                  const payload = getDragPayload();
                  if (payload === null || !canDropInto(payload.paths, entry.path)) {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  event.dataTransfer.dropEffect = transferMode(
                    payload.paths,
                    entry.path,
                    event.ctrlKey,
                    event.shiftKey,
                  );
                  if (listDrop) {
                    setListDrop(false);
                  }
                  if (dropPath !== entry.path) {
                    setDropPath(entry.path);
                  }
                  scheduleHoverOpen(entry.path);
                }}
                onDragLeave={(event) => {
                  if (entry.kind !== "dir") {
                    return;
                  }
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    return;
                  }
                  if (dropPath === entry.path) {
                    setDropPath(null);
                  }
                  if (hoverOpenRef.current.path === entry.path) {
                    clearHoverOpen();
                  }
                }}
                onDrop={(event) => {
                  if (entry.kind !== "dir") {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  const payload = getDragPayload();
                  setDropPath(null);
                  setListDrop(false);
                  clearHoverOpen();
                  clearDragPayload();
                  if (payload === null || !canDropInto(payload.paths, entry.path)) {
                    return;
                  }
                  const mode = transferMode(
                    payload.paths,
                    entry.path,
                    event.ctrlKey,
                    event.shiftKey,
                  );
                  onDropEntries?.(payload.paths, entry.path, mode);
                }}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${item.size}px`,
                  transform: `translateY(${item.start}px)`,
                  animationDelay:
                    cascadeDelay !== undefined ? `${cascadeDelay}ms` : undefined,
                }}
                onClick={(event) => {
                  if (!isRenaming) {
                    rowClick(event, entry);
                  }
                }}
                onDoubleClick={() => {
                  if (!isRenaming) {
                    onActivate(entry);
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!selectedSet.has(entry.path)) {
                    onSelect(entry.path);
                  }
                  onContextMenuEntry?.(entry, event.clientX, event.clientY);
                }}
              >
                <span className="col-name" data-tip={entry.path}>
                  {color != null && isFolderColor(color) ? (
                    <span
                      className="row-dot"
                      style={{ background: colorToken(color) }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <FileIcon entry={entry} iconUrl={icons[entry.path]} />
                  {isRenaming ? (
                    <input
                      className="row-rename"
                      defaultValue={entry.name}
                      autoFocus
                      spellCheck={false}
                      aria-label="Новое имя"
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onMouseDown={(event) => event.stopPropagation()}
                      onFocus={(event) => {
                        const input = event.currentTarget;
                        const dot = entry.name.lastIndexOf(".");
                        const end = dot > 0 ? dot : entry.name.length;
                        input.setSelectionRange(0, end);
                      }}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") {
                          event.preventDefault();
                          onRenameSubmit?.(entry.path, event.currentTarget.value);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          onRenameCancel?.();
                        }
                      }}
                      onBlur={(event) =>
                        onRenameSubmit?.(entry.path, event.currentTarget.value)
                      }
                    />
                  ) : (
                    <span className="col-name-text">{entry.name}</span>
                  )}
                </span>
                <span className="col-size">
                  {entry.kind === "dir" && folderSizes[entry.path] !== undefined
                    ? formatSize(folderSizes[entry.path] ?? 0, "file")
                    : formatSize(entry.size, entry.kind)}
                </span>
                <span className="col-date">{formatDate(entry.modifiedMs)}</span>
              </div>
            );
          })}
        </div>
      </div>
      {band !== null && (
        <div
          className="file-band"
          aria-hidden="true"
          style={{
            left: `${band.left}px`,
            top: `${band.top}px`,
            width: `${band.width}px`,
            height: `${band.height}px`,
          }}
        />
      )}
    </div>
  );
}
