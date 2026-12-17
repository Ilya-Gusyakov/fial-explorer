import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

/**
 * Custom frameless title bar: app icon/name on the left as a drag region
 * (`data-tauri-drag-region="deep"` handles dragging and double-click-maximize
 * in the injected Tauri script; buttons are clickable elements and stay
 * excluded), window controls on the right. Styled with the same glass tokens
 * as the rest of the chrome.
 */
export function TitleBar() {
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
      <div className="titlebar__drag">
        <span className="titlebar__logo" aria-hidden="true" />
        <span className="titlebar__title">Fial Explorer</span>
      </div>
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
