import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import {
  fuzzySearch,
  metaSearch,
  type Entry,
  type FileKind,
  type MetaHit,
} from "../fs/api";
import { parentOf, useStore } from "../state/store";

interface SearchOverlayProps {
  open: boolean;
  /** Tree to search: the active tab's path; empty disables the overlay. */
  root: string;
  onClose: () => void;
}

const MAX_RESULTS = 8;
const MAX_META_RESULTS = 8;
const DEBOUNCE_MS = 150;
/** One follow-up ask after a `ready: false` reply; each not-ready reply
 * schedules the next one, so the overlay polls until the build finishes. */
const RETRY_MS = 400;

/** One renderable palette row. Meta hits carry no kind from the store: they
 * are revealed through their parent instead of opened directly. */
interface Hit {
  path: string;
  name: string;
  kind: FileKind | null;
}

function hitOf(entry: Entry): Hit {
  return { path: entry.path, name: entry.name, kind: entry.kind };
}

/** Base name of a stored path, used for rows that only have the path. */
function nameOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

function hitOfMeta(hit: MetaHit): Hit {
  return { path: hit.path, name: nameOf(hit.path), kind: null };
}

/** Ctrl+P overlay: fuzzy file search over the active tab's tree, plus metadata.
 * A query starting with `#` searches notes and tags for the rest of the word;
 * an ordinary query appends meta hits after the fuzzy results. */
export function SearchOverlay({ open, root, onClose }: SearchOverlayProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  /** True while the backend is still building the index for this tree. */
  const [indexing, setIndexing] = useState(false);

  // Responses of superseded queries must not land after newer ones.
  const requestSeq = useRef(0);
  // The retry chain holds at most one pending timer at a time.
  const retryTimer = useRef<number | null>(null);

  // `#tag` queries the metadata store; null means the ordinary fuzzy mode.
  const needle = query.trim();
  const tagQuery =
    needle.startsWith("#") && needle.length > 1 ? needle.slice(1) : null;

  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setActive(0);
      setFailed(false);
      setIndexing(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || root === "") {
      return;
    }
    if (needle === "") {
      setResults([]);
      setFailed(false);
      setIndexing(false);
      return;
    }

    const id = ++requestSeq.current;
    const stopTimer = (): void => {
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
    const fresh = (): boolean => requestSeq.current === id;

    if (tagQuery !== null) {
      window.setTimeout(() => {
        if (!fresh()) {
          return;
        }
        metaSearch(tagQuery, MAX_META_RESULTS)
          .then((hits) => {
            if (!fresh()) {
              return;
            }
            setResults(hits.map(hitOfMeta));
            setActive(0);
            setFailed(false);
            setIndexing(false);
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setIndexing(false);
          });
      }, DEBOUNCE_MS);
      return stopTimer;
    }

    const ask = (delayMs: number): void => {
      retryTimer.current = window.setTimeout(() => {
        if (!fresh()) {
          return;
        }
        fuzzySearch(root, needle)
          .then((reply) => {
            if (!fresh()) {
              return;
            }
            if (reply.ready) {
              setResults(reply.entries.slice(0, MAX_RESULTS).map(hitOf));
              setActive(0);
              setFailed(false);
              setIndexing(false);
              // Meta hits join the list when they exist; a failure here only
              // means fewer rows, the fuzzy results stay.
              metaSearch(needle, MAX_META_RESULTS)
                .then((hits) => {
                  if (!fresh()) {
                    return;
                  }
                  setResults((current) => {
                    const seen = new Set(current.map((hit) => hit.path));
                    return [
                      ...current,
                      ...hits
                        .map(hitOfMeta)
                        .filter((hit) => !seen.has(hit.path)),
                    ];
                  });
                })
                .catch(() => {
                  // Meta is an addition, not a requirement.
                });
            } else {
              // Index build in flight: show the busy note and ask again.
              setResults([]);
              setIndexing(true);
              ask(RETRY_MS);
            }
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setIndexing(false);
          });
      }, delayMs);
    };

    ask(DEBOUNCE_MS);
    return stopTimer;
  }, [open, needle, tagQuery, root]);

  if (!open) {
    return null;
  }

  /** Dirs navigate into; files and meta hits are revealed in their parent. */
  function commit(index: number): void {
    const hit = results[index];
    if (hit === undefined) {
      return;
    }
    onClose();

    const store = useStore.getState();
    if (hit.kind === "dir") {
      void store.loadDir(hit.path);
      return;
    }
    const parent = parentOf(hit.path);
    if (parent === null) {
      return;
    }
    void store.loadDir(parent).then(() => {
      store.select(hit.path);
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

  const list = results.map((hit, index) => (
    <li
      key={hit.path}
      className={index === active ? "palette__item active" : "palette__item"}
      data-tip={hit.path}
      onMouseDown={(event) => {
        event.preventDefault();
        commit(index);
      }}
    >
      {hit.name}
      <span className="palette__item-path">{hit.path}</span>
    </li>
  ));

  return (
    <div className="palette" onKeyDown={onKeyDown}>
      <input
        className="palette__input"
        autoFocus
        placeholder="Файл в этой папке… или #тег"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <ul className="palette__list">
        {tagQuery !== null && <li className="palette__tag">Тег: #{tagQuery}</li>}
        {list}
        {indexing && needle !== "" && !failed && (
          <li className="palette__empty">Индексирую…</li>
        )}
        {needle !== "" && results.length === 0 && !indexing && !failed && (
          <li className="palette__empty">Ничего не найдено</li>
        )}
        {failed && <li className="palette__empty">Поиск не удался</li>}
      </ul>
    </div>
  );
}
