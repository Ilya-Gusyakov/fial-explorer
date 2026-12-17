import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState } from "react";

import { formatDate, formatSize } from "../format";
import { getEntryMetaBulk, type Entry } from "../fs/api";
import { colorToken, isFolderColor } from "../meta/meta";
import { useStore } from "../state/store";

interface FileListProps {
  entries: Entry[];
  selection: string | null;
  onActivate: (entry: Entry) => void;
  onSelectionChange: (path: string) => void;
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

export function FileList({ entries, selection, onActivate, onSelectionChange }: FileListProps) {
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

  const visiblePaths: string[] = [];
  const seen = new Set<string>();
  for (const item of virtualizer.getVirtualItems()) {
    const path = entries[item.index]?.path;
    if (path !== undefined && !seen.has(path)) {
      seen.add(path);
      visiblePaths.push(path);
    }
  }
  // A string key keeps the effect from re-running on every render's new array.
  const visibleKey = visiblePaths.join("\u0000");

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
    <div className="file-list" role="listbox" aria-label="Файлы">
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
              >
                <span className="col-name" title={entry.path}>
                  {color != null && isFolderColor(color) ? (
                    <span
                      className="row-dot"
                      style={{ background: colorToken(color) }}
                      aria-hidden="true"
                    />
                  ) : null}
                  {entry.kind === "dir" ? <span className="marker">▸ </span> : null}
                  {entry.name}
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
