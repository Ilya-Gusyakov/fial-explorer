import type { Drive } from "../fs/api";
import { formatSize } from "../format";
import { CLEANUP_PATH } from "../cleanup/cleanup";
import { PERSONALIZE_PATH } from "../personalize/personalize";
import { splitPath } from "../path/breadcrumbs";

interface SidebarProps {
  drives: Drive[];
  homePath: string | null;
  activePath: string;
  bookmarks: string[];
  /** True when the active tab shows the home dashboard (empty path). */
  isHomeView: boolean;
  /** Folded into a thin icon rail (labels hidden, tooltips carry the names). */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** On the home page the toolbar is hidden: search lives next to the toggle. */
  onSearch?: () => void;
  onHome: () => void;
  onOpen: (path: string) => void;
  onAddBookmark: () => void;
  onRemoveBookmark: (path: string) => void;
}

/** Tooltip for a drive row; `null` sizes mean the volume is not ready. */
function driveTooltip(drive: Drive): string | null {
  if (drive.kind === "wsl") {
    return `WSL · ${drive.path}`;
  }
  if (drive.freeBytes === null || drive.totalBytes === null) {
    return null;
  }
  const free = formatSize(drive.freeBytes, "file");
  const total = formatSize(drive.totalBytes, "file");
  return `Свободно ${free} из ${total}`;
}

/** True when `activePath` is the drive root or lies inside it. */
function isActiveDriveRoot(activePath: string, drive: Drive): boolean {
  return (
    activePath.length >= drive.path.length &&
    activePath.slice(0, drive.path.length).toUpperCase() === drive.path.toUpperCase()
  );
}

/** Last segment of a path for a compact label, e.g. `C:\a\b` → `b`. */
function shortName(path: string): string {
  const crumbs = splitPath(path);
  return crumbs[crumbs.length - 1]?.label ?? path;
}

/**
 * Left navigation column: quick access (home), drives with free-space
 * tooltips and user bookmarks. Always visible — the place for jumping around
 * the file system, like the navigation pane of Explorer/Dolphin.
 */
export function Sidebar({
  drives,
  homePath,
  activePath,
  bookmarks,
  isHomeView,
  collapsed = false,
  onToggleCollapse,
  onSearch,
  onHome,
  onOpen,
  onAddBookmark,
  onRemoveBookmark,
}: SidebarProps) {
  return (
    <aside
      className={collapsed ? "sidebar sidebar--collapsed" : "sidebar"}
      aria-label="Навигация"
    >
      {(onToggleCollapse !== undefined || onSearch !== undefined) && (
        <div className="sidebar__head">
          {onSearch !== undefined && (
            <button
              type="button"
              className="sidebar__search"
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
          )}
          {onToggleCollapse !== undefined && (
          <button
            type="button"
            className="sidebar__collapse"
            data-tip={collapsed ? "Развернуть панель" : "Свернуть панель"}
            aria-label={
              collapsed ? "Развернуть боковую панель" : "Свернуть боковую панель"
            }
            aria-expanded={!collapsed}
            onClick={onToggleCollapse}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
              <rect
                x="1.8"
                y="2.4"
                width="12.4"
                height="11.2"
                rx="2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <path
                d="M6 2.8v10.4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
              <path
                d={collapsed ? "m8.6 6 2 2-2 2" : "m10.6 6-2 2 2 2"}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          )}
        </div>
      )}
      <section className="sidebar__section">
        <div className="sidebar__title">Быстрый доступ</div>
        <button
          type="button"
          className={isHomeView ? "sidebar__item active" : "sidebar__item"}
          data-tip="Домашний экран"
          onClick={onHome}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M2.5 7.2 8 2.4l5.5 4.8M4 6.2V13.4h3V9.6h2v3.8h3V6.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="sidebar__label">Домой</span>
        </button>
        {homePath !== null && (
          <button
            type="button"
            className={activePath === homePath ? "sidebar__item active" : "sidebar__item"}
            data-tip={`Домашняя папка · ${homePath}`}
            data-drop-dir={homePath}
            onClick={() => onOpen(homePath)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M1.5 4.3c0-.7.6-1.3 1.3-1.3h3.1c.4 0 .7.2 1 .5l1.1 1.3h5.4c.7 0 1.3.6 1.3 1.3v6.1c0 .7-.6 1.3-1.3 1.3H2.8c-.7 0-1.3-.6-1.3-1.3V4.3Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
            <span className="sidebar__label">Домашняя папка</span>
          </button>
        )}
      </section>

      <section className="sidebar__section">
        <div className="sidebar__title">Диски</div>
        {drives.length === 0 && <div className="sidebar__empty">Нет дисков</div>}
        {drives.map((drive) => (
          <button
            key={drive.path}
            type="button"
            className={
              isActiveDriveRoot(activePath, drive)
                ? "sidebar__item active"
                : "sidebar__item"
            }
            data-tip={
              driveTooltip(drive) === null
                ? drive.label
                : `${drive.label} · ${driveTooltip(drive)}`
            }
            data-drop-dir={drive.path}
            onClick={() => onOpen(drive.path)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <rect
                x="1.8"
                y="3.2"
                width="12.4"
                height="9.6"
                rx="1.6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M4 10.2h4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              <circle cx="11.4" cy="10.2" r="0.9" fill="currentColor" />
            </svg>
            <span className="sidebar__label">{drive.label}</span>
          </button>
        ))}
      </section>

      <section className="sidebar__section">
        <div className="sidebar__title">
          <span>Закладки</span>
          <button
            type="button"
            className="sidebar__add"
            data-tip="Добавить текущую папку в закладки (Ctrl+D)"
            aria-label="Добавить текущую папку в закладки"
            onClick={onAddBookmark}
          >
            +
          </button>
        </div>
        {bookmarks.length === 0 && (
          <div className="sidebar__empty">Ctrl+D — добавить папку</div>
        )}
        {bookmarks.map((path) => (
          <div
            key={path}
            className={
              path === activePath ? "sidebar__bookmark active" : "sidebar__bookmark"
            }
            data-drop-dir={path}
          >
            <button
              type="button"
              className="sidebar__item sidebar__bookmark-open"
              data-tip={path}
              onClick={() => onOpen(path)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M4 2.4h8v11.2L8 10.6l-4 3V2.4Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="sidebar__label">{shortName(path)}</span>
            </button>
            <button
              type="button"
              className="sidebar__remove"
              data-tip="Убрать закладку"
              aria-label={`Убрать закладку ${path}`}
              onClick={() => onRemoveBookmark(path)}
            >
              ×
            </button>
          </div>
        ))}
      </section>
      <section className="sidebar__section">
        <div className="sidebar__title">Настройки</div>
        <button
          type="button"
          className={
            activePath === PERSONALIZE_PATH ? "sidebar__item active" : "sidebar__item"
          }
          data-tip="Цвета и стекло"
          onClick={() => onOpen(PERSONALIZE_PATH)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M8 2.2a5.8 5.8 0 1 0 0 11.6c.9 0 1.3-.5 1.3-1.1 0-.6-.3-1-.3-1.5 0-.6.5-1 1.1-1h1.2c1.4 0 2.5-1 2.5-2.5C13.8 4.6 11.2 2.2 8 2.2ZM4.9 8.3a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm1.9-2.6a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm2.8 0a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="sidebar__label">Персонализация</span>
        </button>
        <button
          type="button"
          className={
            activePath === CLEANUP_PATH ? "sidebar__item active" : "sidebar__item"
          }
          data-tip="Очистка мусора"
          onClick={() => onOpen(CLEANUP_PATH)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M9.8 2.2 5.6 6.4M10.8 3.2l1.1 1.1M4.2 6.6l4.4 4.4M3.4 7.4c-.9 1-1.5 2.7-1.7 5 2.3-.2 4-.8 5-1.7.8-.8.8-1.6 0-2.4l-1-1c-.8-.8-1.6-.8-2.3.1Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="sidebar__label">Очистка</span>
        </button>
      </section>
    </aside>
  );
}
