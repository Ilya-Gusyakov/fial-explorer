import { useState, type DragEvent } from "react";

import { CLEANUP_PATH } from "../cleanup/cleanup";
import { PERSONALIZE_PATH } from "../personalize/personalize";
import { clearDragPayload, getDragPayload } from "../dnd/drag";
import { canDropInto, transferMode, type TransferMode } from "../dnd/transfer";
import type { Tab } from "../state/store";
import { tabPath } from "../state/store";

interface TabsProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** Opens the home dashboard in a new tab. */
  onNew: () => void;
  /** Dropped on a tab: transfer the dragged paths into the tab's directory. */
  onDropEntries?: (paths: string[], dst: string, mode: TransferMode) => void;
}

/** Last path segment, e.g. `C:\Users\ilyag\source` → `source`. */
function title(path: string): string {
  if (path === "") {
    return "Домой";
  }
  if (path === PERSONALIZE_PATH) {
    return "Персонализация";
  }
  if (path === CLEANUP_PATH) {
    return "Очистка";
  }
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

export function Tabs({
  tabs,
  activeId,
  onActivate,
  onClose,
  onNew,
  onDropEntries,
}: TabsProps) {
  const [dropTab, setDropTab] = useState<string | null>(null);

  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => {
        const path = tabPath(tab);
        const droppable =
          path !== "" && path !== PERSONALIZE_PATH && path !== CLEANUP_PATH;
        const handlers = {
          onDragOver: (event: DragEvent<HTMLButtonElement>) => {
            if (!droppable) {
              return;
            }
            const payload = getDragPayload();
            if (payload === null || !canDropInto(payload.paths, path)) {
              return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = transferMode(
              payload.paths,
              path,
              event.ctrlKey,
              event.shiftKey,
            );
            if (dropTab !== tab.id) {
              setDropTab(tab.id);
            }
          },
          onDragLeave: (event: DragEvent<HTMLButtonElement>) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
              return;
            }
            if (dropTab === tab.id) {
              setDropTab(null);
            }
          },
          onDrop: (event: DragEvent<HTMLButtonElement>) => {
            event.preventDefault();
            event.stopPropagation();
            const payload = getDragPayload();
            setDropTab(null);
            clearDragPayload();
            if (payload === null || !droppable || !canDropInto(payload.paths, path)) {
              return;
            }
            const mode = transferMode(
              payload.paths,
              path,
              event.ctrlKey,
              event.shiftKey,
            );
            onDropEntries?.(payload.paths, path, mode);
          },
        };
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={tab.id === activeId}
            className={
              (tab.id === activeId ? "tab active" : "tab") +
              (dropTab === tab.id ? " drop-target" : "")
            }
            data-tip={
              path === ""
                ? "Домой"
                : path === PERSONALIZE_PATH
                  ? "Персонализация"
                  : path === CLEANUP_PATH
                    ? "Очистка мусора"
                    : path
            }
            onClick={() => onActivate(tab.id)}
            {...handlers}
          >
            <span className="tab__title">{title(path)}</span>
            <span
              className="tab__close"
              role="button"
              aria-label="Закрыть вкладку"
              onClick={(event) => {
                event.stopPropagation();
                onClose(tab.id);
              }}
            >
              ×
            </span>
          </button>
        );
      })}
      <button
        type="button"
        className="tab tab--new"
        data-tip="Новая вкладка — домашний экран"
        aria-label="Новая вкладка"
        onClick={onNew}
      >
        +
      </button>
    </div>
  );
}
