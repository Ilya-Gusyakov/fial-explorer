interface BookmarksPanelProps {
  bookmarks: string[];
  activePath: string | null;
  onOpen: (path: string) => void;
  onRemove: (path: string) => void;
}

/** Narrow left column listing bookmarked folders; absent when there are none,
 * so the file list keeps its width in a fresh install. */
export function BookmarksPanel({
  bookmarks,
  activePath,
  onOpen,
  onRemove,
}: BookmarksPanelProps) {
  if (bookmarks.length === 0) {
    return null;
  }

  return (
    <aside className="bookmarks" aria-label="Закладки">
      {bookmarks.map((path) => (
        <div
          key={path}
          className={
            path === activePath ? "bookmarks__item active" : "bookmarks__item"
          }
        >
          <button
            type="button"
            className="bookmarks__open"
            title={path}
            onClick={() => onOpen(path)}
          >
            {path}
          </button>
          <button
            type="button"
            className="bookmarks__remove"
            title="Убрать закладку"
            aria-label={`Убрать закладку ${path}`}
            onClick={() => onRemove(path)}
          >
            ×
          </button>
        </div>
      ))}
    </aside>
  );
}
