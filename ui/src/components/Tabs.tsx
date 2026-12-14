import type { Tab } from "../state/store";
import { tabPath } from "../state/store";

interface TabsProps {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}

/** Last path segment, e.g. `C:\Users\ilyag\source` → `source`. */
function title(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

export function Tabs({ tabs, activeId, onActivate, onClose }: TabsProps) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === activeId}
          className={tab.id === activeId ? "tab active" : "tab"}
          title={tabPath(tab)}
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
    </div>
  );
}
