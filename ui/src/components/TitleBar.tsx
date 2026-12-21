import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

/**
 * Custom frameless title bar: app icon/name on the left as a drag region
 * (`data-tauri-drag-region="deep"` handles dragging and double-click-maximize
 * in the injected Tauri script; buttons are clickable elements and stay
 * excluded), window controls on the right. Styled with the same glass tokens
 * as the rest of the chrome.
 */
export function TitleBar({ onSearch }: { onSearch?: () => void }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    const appWindow = getCurrentWindow();
    const sync = () => {
      void appWindow
        .isMaximized()
        .then((value) => {
          if (!disposed) {
            setMaximized(value);
          }
        })
        .catch(() => {});
    };
    sync();
    const unlisten = appWindow.onResized(sync);
    return () => {
      disposed = true;
      void unlisten.then((stop) => stop()).catch(() => {});
    };
  }, []);

  const appWindow = getCurrentWindow();

  return (
    <div className="titlebar" data-tauri-drag-region="deep">
      <div className="titlebar__drag" data-tauri-drag-region="deep">
        <span className="brand" data-tauri-drag-region="deep">
          <span className="brand__mark" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24">
              <g fill="currentColor">
                <ellipse cx="12" cy="6.4" rx="2.4" ry="3.5" />
                <ellipse cx="12" cy="6.4" rx="2.4" ry="3.5" transform="rotate(72 12 12)" />
                <ellipse cx="12" cy="6.4" rx="2.4" ry="3.5" transform="rotate(144 12 12)" />
                <ellipse cx="12" cy="6.4" rx="2.4" ry="3.5" transform="rotate(216 12 12)" />
                <ellipse cx="12" cy="6.4" rx="2.4" ry="3.5" transform="rotate(288 12 12)" />
              </g>
              <circle cx="12" cy="12" r="1.9" fill="var(--fx-accent-fg, #0b1a1f)" opacity="0.9" />
            </svg>
          </span>
          <span className="brand__text">
            <span className="brand__name">Fial</span>
            <span className="brand__sub">explorer</span>
          </span>
        </span>
      </div>
      {onSearch !== undefined && (
        <button
          type="button"
          className="titlebar__search"
          aria-label="Поиск"
          data-tip="Поиск (Ctrl+P)"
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
      <div className="titlebar__controls">
        <button
          type="button"
          className="titlebar__btn"
          aria-label="Свернуть"
          data-tip="Свернуть"
          onClick={() => void appWindow.minimize()}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1 5h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="titlebar__btn"
          aria-label={maximized ? "Восстановить" : "Развернуть"}
          data-tip={maximized ? "Восстановить" : "Развернуть"}
          onClick={() => void appWindow.toggleMaximize()}
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <rect x="0.6" y="3" width="6.4" height="6.4" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.1" />
              <path d="M3 3V1.8A1.2 1.2 0 0 1 4.2 0.6h4A1.2 1.2 0 0 1 9.4 1.8v4A1.2 1.2 0 0 1 8.2 7H7" fill="none" stroke="currentColor" strokeWidth="1.1" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <rect x="0.7" y="0.7" width="8.6" height="8.6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.1" />
            </svg>
          )}
        </button>
        <button
          type="button"
          className="titlebar__btn titlebar__btn--close"
          aria-label="Закрыть"
          data-tip="Закрыть"
          onClick={() => void appWindow.close()}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1.2 1.2l7.6 7.6M8.8 1.2L1.2 8.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
