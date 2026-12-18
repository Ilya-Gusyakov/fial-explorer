import { PERSONALIZE_PATH } from "../personalize/personalize";
import type { Tab } from "../state/store";
import { tabPath } from "../state/store";

interface TabsProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** Opens the home dashboard in a new tab. */
  onNew: () => void;
}

/** Last path segment, e.g. `C:\Users\ilyag\source` → `source`. */
function title(path: string): string {
  if (path === "") {
    return "Домой";
  }
  if (path === PERSONALIZE_PATH) {
    return "Персонализация";
  }
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

export function Tabs({ tabs, activeId, onActivate, onClose, onNew }: TabsProps) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === activeId}
          className={tab.id === activeId ? "tab active" : "tab"}
          data-tip={
            tabPath(tab) === ""
              ? "Домой"
              : tabPath(tab) === PERSONALIZE_PATH
                ? "Персонализация"
                : tabPath(tab)
          }
          onClick={() => onActivate(tab.id)}
        >
          <span className="tab__title">{title(tabPath(tab))}</span>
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
      ))}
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
