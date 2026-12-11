import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef } from "react";

import { formatDate, formatSize } from "../format";
import type { Entry } from "../fs/api";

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
