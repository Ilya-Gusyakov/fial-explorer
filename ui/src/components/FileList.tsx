import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";

import { formatDate, formatSize } from "../format";
import { fileIcons, getEntryMetaBulk, type Entry } from "../fs/api";
import { fileIconKind } from "../icons/fileIcon";
import { colorToken, isFolderColor } from "../meta/meta";
import { useStore } from "../state/store";
import { FileIcon } from "./FileIcon";

interface FileListProps {
  entries: Entry[];
  selection: string | null;
  onActivate: (entry: Entry) => void;
  onSelectionChange: (path: string) => void;
  /** Right-click on a row: the row gets selected first, then this fires with
   * the cursor position. */
  onContextMenuEntry?: (entry: Entry, x: number, y: number) => void;
  /** Right-click on the empty area (or the header) of the list. */
  onContextMenuBackground?: (x: number, y: number) => void;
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
  selection,
  onActivate,
  onSelectionChange,
  onContextMenuEntry,
  onContextMenuBackground,
}: FileListProps) {
  const rowHeight = useRowHeight();
  const scrollRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 20,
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

  const visiblePaths: string[] = [];
  const visibleShellPaths: string[] = [];
  const seen = new Set<string>();
  for (const item of virtualizer.getVirtualItems()) {
    const entry = entries[item.index];
    if (entry === undefined || seen.has(entry.path)) {
      continue;
    }
    seen.add(entry.path);
    visiblePaths.push(entry.path);
    if (entry.kind !== "dir" && fileIconKind(entry.name) === "generic") {
      visibleShellPaths.push(entry.path);
    }
  }
  // A string key keeps the effect from re-running on every render's new array.
  const visibleKey = visiblePaths.join("\u0000");
  const shellKey = visibleShellPaths.join("\u0000");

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

  return (
    <div
      className="file-list"
      role="listbox"
      aria-label="Файлы"
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenuBackground?.(event.clientX, event.clientY);
      }}
    >
      <div className="file-list__head">
        <span className="col-name">Имя</span>
        <span className="col-size">Размер</span>
        <span className="col-date">Изменён</span>
      </div>
      <div className="file-list__body" ref={scrollRef}>
        <div style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative" }}>
          {virtualizer.getVirtualItems().map((item) => {
            const entry = entries[item.index];
            if (entry === undefined) {
              return null;
            }
            const selected = entry.path === selection;
            const color = colors[entry.path];
            return (
              <div
                key={entry.path}
                role="option"
                aria-selected={selected}
                className={selected ? "row selected" : "row"}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${item.size}px`,
                  transform: `translateY(${item.start}px)`,
                }}
                onClick={() => onSelectionChange(entry.path)}
                onDoubleClick={() => onActivate(entry)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectionChange(entry.path);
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
                  <span className="col-name-text">{entry.name}</span>
                </span>
                <span className="col-size">{formatSize(entry.size, entry.kind)}</span>
                <span className="col-date">{formatDate(entry.modifiedMs)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
