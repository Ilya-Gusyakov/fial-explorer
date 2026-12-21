import { convertFileSrc } from "@tauri-apps/api/core";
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

import { beginRowPointerDrag } from "../dnd/dragController";
import { formatDate, formatSize } from "../format";
import {
  fileIcons,
  getEntryMetaBulk,
  type Entry,
  type SortKey,
} from "../fs/api";
import { fileIconKind } from "../icons/fileIcon";
import {
  gridBandIndexes,
  gridMetrics,
  gridRowCount,
  gridRowIndexes,
  type GridMetrics,
  type ViewMode,
} from "../grid/grid";
import { colorToken, isFolderColor } from "../meta/meta";
import { previewKind } from "../preview/kind";
import type { SortState } from "../state/sort";
import { clipboardPathSet, normalizeClipPath } from "../state/clipMark";
import { useStore } from "../state/store";
import { bandIndexes, edgeScrollDir } from "../state/band";
import { FileIcon } from "./FileIcon";

interface FileListProps {
  entries: Entry[];
  /** Directory this list shows: drop target for the list background. */
  dirPath: string;
  /** Pane index (0 or 1) baked into folder-row drop zones. */
  paneIndex?: number;
  selection: string[];
  /** Keyboard focus row (Ctrl+arrows move it without changing selection). */
  cursor: string | null;
  /** This pane is the active one; typing starts the quick filter only here. */
  active?: boolean;
  /** Layout of the listing: virtualized rows or a thumbnail card grid. */
  viewMode?: ViewMode;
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

/** Inline filename editor shared by the list row and the grid card. */
function RenameField({
  name,
  onCommit,
  onCancel,
}: {
  name: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  return (
    <input
      className="row-rename"
      defaultValue={name}
      autoFocus
      spellCheck={false}
      aria-label="Новое имя"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onFocus={(event) => {
        const input = event.currentTarget;
        const dot = name.lastIndexOf(".");
        const end = dot > 0 ? dot : name.length;
        input.setSelectionRange(0, end);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          onCommit(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
      onBlur={(event) => onCommit(event.currentTarget.value)}
    />
  );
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
  paneIndex = 0,
  selection,
  cursor,
  active = true,
  viewMode = "list",
  filter = "",
  onFilterChange,
  renamingPath = null,
  onRenameSubmit,
  onRenameCancel,
  sort,
  onSort,
  onActivate,
  onSelect,
  onToggleSelect,
  onSelectRange,
  onSelectPaths,
  onClearSelection,
  onContextMenuEntry,
  onContextMenuBackground,
}: FileListProps) {
  const rowHeight = useRowHeight();
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const isGrid = viewMode === "grid";

  // Grid columns follow the scroll body width (a split pane resizes it).
  const [bodyWidth, setBodyWidth] = useState(0);
  useEffect(() => {
    const body = scrollRef.current;
    if (body === null) {
      return;
    }
    const update = (): void => setBodyWidth(body.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  const metrics = useMemo(() => gridMetrics(bodyWidth), [bodyWidth]);

  const virtualizer = useVirtualizer({
    count: isGrid ? gridRowCount(entries.length, metrics.cols) : entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (isGrid ? metrics.cardH + metrics.gap : rowHeight),
    overscan: isGrid ? 3 : 20,
  });
  // A new layout or column count remaps virtual rows; drop cached sizes.
  useEffect(() => {
    virtualizer.measure();
  }, [isGrid, metrics.cols, virtualizer]);
  // The band hit-test reads the latest entries/selection without re-binding
  // window listeners on every store update.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const rowHeightRef = useRef(rowHeight);
  rowHeightRef.current = rowHeight;
  const isGridRef = useRef(isGrid);
  isGridRef.current = isGrid;
  const gridRef = useRef<GridMetrics>(metrics);
  gridRef.current = metrics;
  // Auto-scroll loop while the band pointer sits near the list edge.
  const autoScrollRef = useRef<{ dir: -1 | 0 | 1; frame: number }>({ dir: 0, frame: 0 });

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
  const clipboard = useStore((state) => state.clipboard);
  const clipSet = useMemo(() => clipboardPathSet(clipboard), [clipboard]);
  // Rows that appeared with the current listing fade in one after another.
  const [cascade, setCascade] = useState<Record<string, number>>({});
  const previousPathsRef = useRef<Set<string>>(new Set());
  // Quick filter: focus flag and a helper handle for the pill input.
  const [filterFocused, setFilterFocused] = useState(false);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const wantFilterFocusRef = useRef(false);

  const virtualItems = virtualizer.getVirtualItems();
  // In grid mode each virtual item is a row of `cols` cards.
  const visibleIndexes: number[] = [];
  for (const item of virtualItems) {
    if (isGrid) {
      for (const index of gridRowIndexes(item.index, metrics.cols, entries.length)) {
        visibleIndexes.push(index);
      }
    } else {
      visibleIndexes.push(item.index);
    }
  }
  const visiblePaths: string[] = [];
  const visibleShellPaths: string[] = [];
  const visibleDirPaths: string[] = [];
  const seen = new Set<string>();
  for (const index of visibleIndexes) {
    const entry = entries[index];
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
    const target = isGrid ? Math.floor(index / metrics.cols) : index;
    virtualizer.scrollToIndex(target, { align: "auto", behavior: "smooth" });
  }, [cursor, entries, isGrid, metrics.cols, virtualizer]);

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
      const hitIndexes = isGridRef.current
        ? gridBandIndexes(
            top,
            bottom,
            Math.min(drag.x0, drag.x1) - rect.left,
            Math.max(drag.x0, drag.x1) - rect.left,
            gridRef.current,
            list.length,
          )
        : bandIndexes(top, bottom, rowHeightRef.current, list.length);
      const hit = hitIndexes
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
    if (target?.closest(".row, .card") != null) {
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
      className="file-list"
      data-drop-dir={dirPath}
      role="listbox"
      aria-label="Файлы"
      aria-multiselectable="true"
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenuBackground?.(event.clientX, event.clientY);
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
          style={{
            height: `${virtualizer.getTotalSize() + (isGrid ? metrics.pad * 2 : 0)}px`,
            position: "relative",
          }}
        >
          {isGrid
            ? virtualItems.map((item) => (
                <div
                  key={item.key}
                  className="card-row"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${metrics.cardH}px`,
                    padding: `0 ${metrics.pad}px`,
                    display: "flex",
                    gap: `${metrics.gap}px`,
                    transform: `translateY(${item.start + metrics.pad}px)`,
                  }}
                >
                  {gridRowIndexes(item.index, metrics.cols, entries.length).map((index) => {
                    const entry = entries[index];
                    if (entry === undefined) {
                      return null;
                    }
                    const selected = selectedSet.has(entry.path);
                    const clipped =
                      clipboard !== null && clipSet.has(normalizeClipPath(entry.path))
                        ? clipboard.mode
                        : null;
                    const color = colors[entry.path];
                    const showCursor = !selected && cursor === entry.path;
                    const isRenaming = renamingPath === entry.path;
                    const cascadeDelay = cascade[entry.path];
                    const isImage = previewKind(entry) === "image";
                    return (
                      <div
                        key={entry.path}
                        role="option"
                        aria-selected={selected}
                        data-tip={entry.path}
                        className={
                          (selected ? "card selected" : "card") +
                          (showCursor ? " cursor" : "") +
                          (isRenaming ? " renaming" : "") +
                          (entry.hidden ? " row--hidden" : "") +
                          (clipped !== null ? ` clip--${clipped}` : "") +
                          (cascadeDelay !== undefined ? " row--enter" : "")
                        }
                        data-drop-dir={entry.kind === "dir" ? entry.path : undefined}
                        data-drop-pane={entry.kind === "dir" ? String(paneIndex) : undefined}
                        data-drop-open={entry.kind === "dir" ? "1" : undefined}
                        onDragStart={(event) => event.preventDefault()}
                        onPointerDown={(event) => {
                          if (isRenaming) {
                            return;
                          }
                          beginRowPointerDrag(event, {
                            path: entry.path,
                            name: entry.name,
                            paths: selected ? [...selection] : [entry.path],
                            selected,
                          });
                        }}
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
                        style={{
                          width: `${metrics.cellW}px`,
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
                        <span className="card__thumb">
                          {isImage ? (
                            <img
                              className="card__img"
                              src={convertFileSrc(entry.path)}
                              alt=""
                              loading="lazy"
                              draggable={false}
                            />
                          ) : (
                            <FileIcon entry={entry} iconUrl={icons[entry.path]} />
                          )}
                        </span>
                        {isRenaming ? (
                          <RenameField
                            name={entry.name}
                            onCommit={(value) => onRenameSubmit?.(entry.path, value)}
                            onCancel={() => onRenameCancel?.()}
                          />
                        ) : (
                          <span className="card__name">{entry.name}</span>
                        )}
                        {color != null && isFolderColor(color) ? (
                          <span
                            className="row-dot card__dot"
                            style={{ background: colorToken(color) }}
                            aria-hidden="true"
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))
            : virtualItems.map((item) => {
                const entry = entries[item.index];
                if (entry === undefined) {
                  return null;
                }
                const selected = selectedSet.has(entry.path);
                const clipped =
                  clipboard !== null && clipSet.has(normalizeClipPath(entry.path))
                    ? clipboard.mode
                    : null;
                const color = colors[entry.path];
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
                      (isRenaming ? " renaming" : "") +
                      (entry.hidden ? " row--hidden" : "") +
                      (clipped !== null ? ` clip--${clipped}` : "") +
                      (cascadeDelay !== undefined ? " row--enter" : "")
                    }
                    data-drop-dir={entry.kind === "dir" ? entry.path : undefined}
                    data-drop-pane={entry.kind === "dir" ? String(paneIndex) : undefined}
                    data-drop-open={entry.kind === "dir" ? "1" : undefined}
                    onDragStart={(event) => event.preventDefault()}
                    onPointerDown={(event) => {
                      if (isRenaming) {
                        return;
                      }
                      beginRowPointerDrag(event, {
                        path: entry.path,
                        name: entry.name,
                        paths: selected ? [...selection] : [entry.path],
                        selected,
                      });
                    }}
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
                        <RenameField
                          name={entry.name}
                          onCommit={(value) => onRenameSubmit?.(entry.path, value)}
                          onCancel={() => onRenameCancel?.()}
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
