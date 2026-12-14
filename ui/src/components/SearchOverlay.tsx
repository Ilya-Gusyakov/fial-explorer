import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { fuzzySearch, type Entry } from "../fs/api";
import { parentOf, useStore } from "../state/store";

interface SearchOverlayProps {
  open: boolean;
  /** Tree to search: the active tab's path; empty disables the overlay. */
  root: string;
  onClose: () => void;
}

const MAX_RESULTS = 8;
const DEBOUNCE_MS = 150;

/** Ctrl+P overlay: fuzzy file search over the active tab's tree. */
export function SearchOverlay({ open, root, onClose }: SearchOverlayProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Entry[]>([]);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);

  // Responses of superseded queries must not land after newer ones.
  const requestSeq = useRef(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setActive(0);
      setFailed(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || root === "") {
      return;
    }
    const needle = query.trim();
    if (needle === "") {
      setResults([]);
      setFailed(false);
      return;
    }

    const id = ++requestSeq.current;
    const timer = setTimeout(() => {
      fuzzySearch(root, needle)
        .then((entries) => {
          if (requestSeq.current === id) {
            setResults(entries.slice(0, MAX_RESULTS));
            setActive(0);
            setFailed(false);
          }
        })
        .catch(() => {
          if (requestSeq.current === id) {
            setResults([]);
            setFailed(true);
          }
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, query, root]);

  if (!open) {
    return null;
  }

  /** Dirs navigate into; files are revealed in their parent and selected. */
  function commit(index: number): void {
    const entry = results[index];
    if (entry === undefined) {
      return;
    }
    onClose();

    const store = useStore.getState();
    if (entry.kind === "dir") {
      void store.loadDir(entry.path);
      return;
    }
    const parent = parentOf(entry.path);
    if (parent === null) {
      return;
    }
    void store.loadDir(parent).then(() => {
      store.select(entry.path);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(results.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      commit(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="palette" onKeyDown={onKeyDown}>
      <input
        className="palette__input"
        autoFocus
        placeholder="Файл в этой папке…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <ul className="palette__list">
        {results.map((entry, index) => (
          <li
            key={entry.path}
            className={index === active ? "palette__item active" : "palette__item"}
            title={entry.path}
            onMouseDown={(event) => {
              event.preventDefault();
              commit(index);
            }}
          >
            {entry.name}
            <span className="palette__item-path">{entry.path}</span>
          </li>
        ))}
        {query.trim() !== "" && results.length === 0 && !failed && (
          <li className="palette__empty">Ничего не найдено</li>
        )}
        {failed && <li className="palette__empty">Поиск не удался</li>}
      </ul>
    </div>
  );
}
