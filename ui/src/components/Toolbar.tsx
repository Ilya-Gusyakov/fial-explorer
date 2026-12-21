import { useEffect, useRef, useState } from "react";

import { CLEANUP_PATH } from "../cleanup/cleanup";
import { PERSONALIZE_PATH } from "../personalize/personalize";
import { splitPath } from "../path/breadcrumbs";
import { normalizePathInput } from "../path/input";

interface ToolbarProps {
  path: string;
  /** Home folder for the `~` shortcut in the typed path. */
  homePath?: string | null;
  /** Bumped by the Ctrl+L action to open the editable address field. */
  editSignal?: number;
  /** Hidden entries are shown right now (the eye toggle is lit). */
  showHidden?: boolean;
  onToggleHidden?: () => void;
  /** Navigate to a crumb (an ancestor folder of the active path). */
  onNavigate: (path: string) => void;
  /** Go to the parent folder; disabled at a drive root. */
  onUp: () => void;
  canUp: boolean;
  onRefresh: () => void;
  onSearch: () => void;
  /** Layout of the active pane's file list; the button flips list ↔ grid. */
  viewMode?: "list" | "grid";
  onToggleView?: () => void;
  /** Home dashboard: only the search button stays in the bar. */
  minimal?: boolean;
  /** Bumped when leaving home so the full bar slides in. */
  revealKey?: number;
}

/**
 * Explorer-style command bar under the tabs: navigation buttons, a clickable
 * breadcrumb address bar (click the empty area or Ctrl+L to type a path) and
 * the search button on the right.
 */
export function Toolbar({
  path,
  homePath = null,
  editSignal = 0,
  showHidden = false,
  onToggleHidden,
  onNavigate,
  onUp,
  canUp,
  onRefresh,
  onSearch,
  viewMode = "list",
  onToggleView,
  minimal = false,
  revealKey = 0,
}: ToolbarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const lastSignal = useRef(editSignal);

  const crumbs =
    path === ""
      ? [{ label: "Домой", path: "" }]
      : path === PERSONALIZE_PATH
        ? [{ label: "Персонализация", path: PERSONALIZE_PATH }]
        : path === CLEANUP_PATH
          ? [{ label: "Очистка", path: CLEANUP_PATH }]
          : splitPath(path);

  // Ctrl+L (the `nav.gotoPath` action) opens the editable field.
  useEffect(() => {
    if (editSignal > lastSignal.current) {
      setDraft(path);
      setEditing(true);
    }
    lastSignal.current = editSignal;
  }, [editSignal, path]);

  useEffect(() => {
    if (!editing) {
      return;
    }
    const input = inputRef.current;
    if (input !== null) {
      input.focus();
      input.select();
    }
  }, [editing]);

  function startEdit(): void {
    setDraft(path);
    setEditing(true);
  }

  function commit(): void {
    const next = normalizePathInput(draft, homePath);
    setEditing(false);
    if (next !== "" && next !== path) {
      onNavigate(next);
    }
  }

  const rootClass =
    "toolbar" +
    (minimal ? " toolbar--home" : "") +
    (revealKey > 0 ? " toolbar--revealed" : "");

  return (
    <div className={rootClass} key={revealKey}>
      {!minimal && (
        <>
      <div className="toolbar__nav">
        <button
          type="button"
          className="tool-btn"
          data-tip="Вверх (Backspace)"
          aria-label="Вверх"
          disabled={!canUp}
          onClick={onUp}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M8 13V3M3.6 7.4 8 3l4.4 4.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button
          type="button"
          className="tool-btn"
          data-tip="Обновить"
          aria-label="Обновить"
          onClick={onRefresh}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M12.9 8a4.9 4.9 0 1 1-1.5-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M12.4 1.4v3.4H9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {editing ? (
        <div className="crumbs crumbs--editing">
          <input
            ref={inputRef}
            className="crumbs__input"
            value={draft}
            spellCheck={false}
            aria-label="Путь"
            placeholder="Путь к папке…"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
            }}
            onBlur={() => setEditing(false)}
          />
        </div>
      ) : (
        <nav
          className="crumbs"
          aria-label="Путь"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              startEdit();
            }
          }}
        >
          {crumbs.length === 0 ? (
            <span className="crumbs__empty">—</span>
          ) : (
            crumbs.map((crumb, index) => (
              <span key={crumb.path} className="crumbs__item">
                {index > 0 && (
                  <span className="crumbs__sep" aria-hidden="true">
                    ›
                  </span>
                )}
                <button
                  type="button"
                  className={
                    index === crumbs.length - 1
                      ? "crumbs__btn crumbs__btn--current"
                      : "crumbs__btn"
                  }
                  data-tip={crumb.path}
                  onClick={() => onNavigate(crumb.path)}
                  onDoubleClick={(event) => {
                    if (index === crumbs.length - 1) {
                      event.preventDefault();
                      startEdit();
                    }
                  }}
                >
                  {crumb.label}
                </button>
              </span>
            ))
          )}
        </nav>
      )}
        </>
      )}
      <div className="toolbar__actions">
        {!minimal && (
        <button
          type="button"
          className={showHidden ? "tool-btn tool-btn--on" : "tool-btn"}
          data-tip="Скрытые файлы (Ctrl+H)"
          aria-label="Показать скрытые"
          aria-pressed={showHidden}
          onClick={onToggleHidden}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4S1.5 8 1.5 8Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <circle
              cx="8"
              cy="8"
              r="1.9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            {!showHidden && (
              <path
                d="M2.6 13.4 13.4 2.6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            )}
          </svg>
        </button>
        )}
        {!minimal && onToggleView !== undefined && (
          <button
            type="button"
            className={viewMode === "grid" ? "tool-btn tool-btn--on" : "tool-btn"}
            data-tip={
              viewMode === "grid"
                ? "Список (плитка/список)"
                : "Плитка с превью"
            }
            aria-label="Вид списка"
            aria-pressed={viewMode === "grid"}
            onClick={onToggleView}
          >
            {viewMode === "grid" ? (
              <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M2.5 4h11M2.5 8h11M2.5 12h11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="2" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <rect x="9" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <rect x="2" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <rect x="9" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            )}
          </button>
        )}
        <button
          type="button"
          className="tool-btn"
          data-tip="Поиск (Ctrl+P)"
          aria-label="Поиск"
          onClick={onSearch}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle
              cx="7"
              cy="7"
              r="4.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="m10.4 10.4 3.4 3.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
