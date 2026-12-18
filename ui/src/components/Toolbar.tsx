import { useEffect, useRef } from "react";

import { attachGlassBend } from "../glass/bend";
import { splitPath } from "../path/breadcrumbs";

interface ToolbarProps {
  path: string;
  /** Navigate to a crumb (an ancestor folder of the active path). */
  onNavigate: (path: string) => void;
  /** Go to the parent folder; disabled at a drive root. */
  onUp: () => void;
  canUp: boolean;
  onRefresh: () => void;
  onSearch: () => void;
}

/**
 * Explorer-style command bar under the tabs: navigation buttons, a clickable
 * breadcrumb address bar and the search button on the right.
 */
export function Toolbar({
  path,
  onNavigate,
  onUp,
  canUp,
  onRefresh,
  onSearch,
}: ToolbarProps) {
  const crumbs = path === "" ? [{ label: "Домой", path: "" }] : splitPath(path);
  const rootRef = useRef<HTMLDivElement>(null);

  // Glass refraction on the toolbar buttons (small surfaces: cheap to bend).
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    const disposers = Array.from(root.querySelectorAll<HTMLElement>(".tool-btn")).map(
      (button) =>
        attachGlassBend(button, {
          radius: 10,
          bezel: 8,
          depth: 10,
          gap: 3,
          rainbow: 1.2,
          blur: 5,
        }),
    );
    return () => {
      for (const dispose of disposers) {
        dispose();
      }
    };
  }, []);

  return (
    <div className="toolbar" ref={rootRef}>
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
      <nav className="crumbs" aria-label="Путь">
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
              >
                {crumb.label}
              </button>
            </span>
          ))
        )}
      </nav>
      <div className="toolbar__actions">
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
