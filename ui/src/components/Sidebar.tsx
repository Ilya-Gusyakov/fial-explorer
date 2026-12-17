import type { Drive } from "../fs/api";
import { formatSize } from "../format";
import { splitPath } from "../path/breadcrumbs";

interface SidebarProps {
  drives: Drive[];
  homePath: string | null;
  activePath: string;
  bookmarks: string[];
  /** True when the active tab shows the home dashboard (empty path). */
  isHomeView: boolean;
  onHome: () => void;
  onOpen: (path: string) => void;
  onAddBookmark: () => void;
  onRemoveBookmark: (path: string) => void;
}

/** Tooltip for a drive row; `null` sizes mean the volume is not ready. */
function driveTooltip(drive: Drive): string | null {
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
  onHome,
  onOpen,
  onAddBookmark,
  onRemoveBookmark,
}: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="Навигация">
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
            className={
              activePath === homePath ? "sidebar__item active" : "sidebar__item"
            }
            data-tip={homePath}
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
            data-tip={driveTooltip(drive) ?? undefined}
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
              path === activePath
                ? "sidebar__bookmark active"
                : "sidebar__bookmark"
            }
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
    </aside>
  );
}
