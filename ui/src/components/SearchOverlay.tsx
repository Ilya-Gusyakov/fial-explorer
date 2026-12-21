import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

import "../search.css";

import {
  filterFiles,
  fuzzySearch,
  metaSearch,
  readPreview,
  searchContent,
  type ContentHit,
  type Entry,
  type FileKind,
  type MetaHit,
} from "../fs/api";
import { previewKind, type PreviewKind } from "../preview/kind";
import { compileMatcher } from "../search/match";
import { effectiveFilters, hasEntryFilters, parseQuery } from "../search/query";
import {
  matchesEntryFilters,
  parseExtensions,
  type EntryFilters,
} from "../search/searchFilters";
import { parentOf, useStore } from "../state/store";

interface SearchOverlayProps {
  open: boolean;
  /** Tree to search: the active tab's path; empty disables the overlay. */
  root: string;
  onClose: () => void;
}

type SearchMode = "name" | "content";

const MAX_RESULTS = 8;
const MAX_META_RESULTS = 8;
const DEBOUNCE_MS = 150;
/** Content search scans files on the backend, so it waits a bit longer. */
const CONTENT_DEBOUNCE_MS = 250;
/** Preliminary listing (filters only, no query) waits a touch as well. */
const PRELIMINARY_DEBOUNCE_MS = 200;
/** Upper bound of preliminary results shown while only filters are set. */
const PRELIMINARY_MAX = 50;
/** How many files the client-side regex/glob/substr scan may collect. */
const FILTER_SCAN_MAX = 20000;
/** One follow-up ask after a `ready: false` reply; each not-ready reply
 * schedules the next one, so the overlay polls until the build finishes. */
const RETRY_MS = 400;
/** Lines of a text file shown in the light preview pane. */
const PREVIEW_LINES = 40;

const SIZE_OPTIONS = [
  { value: 0, label: "Любой размер" },
  { value: 1024 * 1024, label: "> 1 МБ" },
  { value: 10 * 1024 * 1024, label: "> 10 МБ" },
  { value: 100 * 1024 * 1024, label: "> 100 МБ" },
] as const;

const DATE_OPTIONS = [
  { value: null, label: "Любая дата" },
  { value: 86_400_000, label: "За сутки" },
  { value: 7 * 86_400_000, label: "За неделю" },
  { value: 30 * 86_400_000, label: "За 30 дней" },
] as const;

/** One renderable palette row. Meta hits carry no kind from the store: they
 * are revealed through their parent instead of opened directly. Content hits
 * add the matched line; entry hits add size and date for the client filters. */
interface Hit {
  path: string;
  name: string;
  kind: FileKind | null;
  size?: number;
  modifiedMs?: number | null;
  snippet?: string;
  line?: number;
}

type PreviewState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; text: string }
  | { state: "error" };

function hitOf(entry: Entry): Hit {
  return {
    path: entry.path,
    name: entry.name,
    kind: entry.kind,
    size: entry.size,
    modifiedMs: entry.modifiedMs,
  };
}

function hitOfContent(hit: ContentHit): Hit {
  return {
    path: hit.path,
    name: hit.name,
    kind: "file",
    size: hit.size,
    modifiedMs: hit.modifiedMs,
    snippet: hit.snippet,
    line: hit.line,
  };
}

/** Shape expected by `previewKind` and the entry filters. */
function entryOfHit(hit: Hit): Entry {
  return {
    name: hit.name,
    path: hit.path,
    kind: hit.kind ?? "file",
    size: hit.size ?? 0,
    modifiedMs: hit.modifiedMs ?? null,
    hidden: false,
  };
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

function firstLines(text: string): string {
  const lines = text.split(/\r?\n/);
  return lines.length > PREVIEW_LINES
    ? lines.slice(0, PREVIEW_LINES).join("\n")
    : text;
}

function previewHint(kind: PreviewKind): string {
  if (kind === "pdf") {
    return "PDF — откроется во вкладке";
  }
  if (kind === "docx") {
    return "Документ Word — откроется во вкладке";
  }
  return "Предпросмотр недоступен";
}

/** Ctrl+P overlay: fuzzy file search over the active tab's tree, plus metadata,
 * and an in-file content search mode. A query starting with `#` searches notes
 * and tags for the rest of the word; an ordinary query appends meta hits after
 * the fuzzy results. The right column previews the active file or folder. */
export function SearchOverlay({ open, root, onClose }: SearchOverlayProps) {
  const showHidden = useStore((state) => state.showHidden);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<SearchMode>("name");
  const [extText, setExtText] = useState("");
  const [sizeFilter, setSizeFilter] = useState(0);
  const [dateFilter, setDateFilter] = useState<number | null>(null);
  const [results, setResults] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  /** True while the backend is still building the index for this tree. */
  const [indexing, setIndexing] = useState(false);
  /** True while a content search request is pending. */
  const [searching, setSearching] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ state: "idle" });
  /** Parse problem of the typed regex/glob pattern, shown instead of results. */
  const [queryError, setQueryError] = useState<string | null>(null);

  // Responses of superseded queries must not land after newer ones.
  const requestSeq = useRef(0);
  // The retry chain holds at most one pending timer at a time.
  const retryTimer = useRef<number | null>(null);

  // Typed `key:value` tokens (ext:, size:, modified:, mode:, scope:, limit:)
  // are parsed out of the query; what is left is the free-text needle.
  const parsed = useMemo(() => parseQuery(query, Date.now()), [query]);
  const needle = parsed.text;
  const contentMode = mode === "content" || parsed.scope === "content";
  // Non-fuzzy name modes and the path scope scan the tree with filterFiles
  // and apply the matcher on the client.
  const scanMode =
    !contentMode && (parsed.mode !== "fuzzy" || parsed.scope === "path");
  // `#tag` queries the metadata store; null means the ordinary search.
  const tagQuery =
    !contentMode &&
    parsed.mode === "fuzzy" &&
    parsed.scope === "name" &&
    needle.startsWith("#") &&
    needle.length > 1
      ? needle.slice(1)
      : null;

  const uiExtensions = useMemo(() => parseExtensions(extText), [extText]);
  const filters = useMemo<EntryFilters>(
    () =>
      effectiveFilters(parsed, {
        extensions: uiExtensions,
        minSize: sizeFilter,
        maxAgeMs: dateFilter,
      }),
    [parsed, uiExtensions, sizeFilter, dateFilter],
  );
  const extensions = filters.extensions;
  const extKey = extensions.join(",");
  const hasFilters = hasEntryFilters(filters);
  /** Filters are set but no query yet: show the matching files right away. */
  const preliminary = needle === "" && hasFilters;
  const modeNote =
    contentMode && (parsed.mode === "regex" || parsed.mode === "glob")
      ? "regex/glob в содержимом не поддерживаются — ищу подстроку"
      : null;

  // Opening the overlay starts fresh: name mode, no query, no filters.
  useEffect(() => {
    requestSeq.current += 1;
    if (!open) {
      return;
    }
    setQuery("");
    setMode("name");
    setExtText("");
    setSizeFilter(0);
    setDateFilter(null);
    setResults([]);
    setActive(0);
    setFailed(false);
    setIndexing(false);
    setSearching(false);
    setQueryError(null);
    setPreview({ state: "idle" });
  }, [open]);

  useEffect(() => {
    if (!open || root === "") {
      return;
    }
    if (needle === "") {
      if (!hasFilters) {
        setResults([]);
        setFailed(false);
        setIndexing(false);
        setSearching(false);
        return;
      }
      // Only filters typed so far: list the files under the root that match
      // them (size and date are applied client-side by `visible` below, the
      // extension filter narrows the walk on the backend).
      const id = ++requestSeq.current;
      const stopTimer = (): void => {
        if (retryTimer.current !== null) {
          window.clearTimeout(retryTimer.current);
          retryTimer.current = null;
        }
      };
      const fresh = (): boolean => requestSeq.current === id;
      setSearching(true);
      setFailed(false);
      setIndexing(false);
      setResults([]);
      setActive(0);
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null;
        if (!fresh()) {
          return;
        }
        filterFiles(root, {
          extensions,
          maxResults: PRELIMINARY_MAX,
          includeHidden: showHidden,
        })
          .then((entries) => {
            if (!fresh()) {
              return;
            }
            setResults(entries.map(hitOf));
            setActive(0);
            setFailed(false);
            setSearching(false);
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setSearching(false);
          });
      }, PRELIMINARY_DEBOUNCE_MS);
      return stopTimer;
    }

    const id = ++requestSeq.current;
    const stopTimer = (): void => {
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
    const fresh = (): boolean => requestSeq.current === id;

    if (contentMode) {
      setQueryError(null);
      setSearching(true);
      setFailed(false);
      setIndexing(false);
      setResults([]);
      setActive(0);
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null;
        if (!fresh()) {
          return;
        }
        searchContent(root, needle, { extensions, includeHidden: showHidden })
          .then((hits) => {
            if (!fresh()) {
              return;
            }
            setResults(hits.map(hitOfContent));
            setActive(0);
            setFailed(false);
            setSearching(false);
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setSearching(false);
          });
      }, CONTENT_DEBOUNCE_MS);
      return stopTimer;
    }

    if (scanMode) {
      const compiled = compileMatcher(
        needle,
        parsed.mode,
        parsed.scope === "path" ? "path" : "name",
      );
      if (compiled.error !== null) {
        setQueryError(compiled.error);
        setResults([]);
        setActive(0);
        setFailed(false);
        setIndexing(false);
        setSearching(false);
        return stopTimer;
      }
      setQueryError(null);
      setSearching(true);
      setFailed(false);
      setIndexing(false);
      setResults([]);
      setActive(0);
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null;
        if (!fresh()) {
          return;
        }
        filterFiles(root, {
          extensions,
          maxResults: FILTER_SCAN_MAX,
          includeHidden: showHidden,
        })
          .then((entries) => {
            if (!fresh()) {
              return;
            }
            setResults(
              entries.filter((entry) => compiled.test(entry)).map(hitOf),
            );
            setActive(0);
            setFailed(false);
            setSearching(false);
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setSearching(false);
          });
      }, DEBOUNCE_MS);
      return stopTimer;
    }

    if (tagQuery !== null) {
      setQueryError(null);
      if (hasFilters) {
        // Meta hits carry no size/date: they are hidden while filters are on.
        setResults([]);
        setFailed(false);
        setIndexing(false);
        setSearching(false);
        return stopTimer;
      }
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null;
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
            setSearching(false);
          })
          .catch(() => {
            if (!fresh()) {
              return;
            }
            setResults([]);
            setFailed(true);
            setIndexing(false);
            setSearching(false);
          });
      }, DEBOUNCE_MS);
      return stopTimer;
    }

    const ask = (delayMs: number): void => {
      retryTimer.current = window.setTimeout(() => {
        retryTimer.current = null;
        if (!fresh()) {
          return;
        }
        fuzzySearch(root, needle, { includeHidden: showHidden })
          .then((reply) => {
            if (!fresh()) {
              return;
            }
            if (reply.ready) {
              setResults(reply.entries.slice(0, MAX_RESULTS).map(hitOf));
              setActive(0);
              setFailed(false);
              setIndexing(false);
              setSearching(false);
              // Meta rows have no size/date, so active filters hide them; the
              // fuzzy rows themselves stay for the client-side filter pass.
              if (hasFilters) {
                return;
              }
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
              setSearching(false);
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
            setSearching(false);
          });
      }, delayMs);
    };

    ask(DEBOUNCE_MS);
    return stopTimer;
    // `extKey` stands for `extensions`: the content search refetches only when
    // the parsed extension list changes, not on size/date filter tweaks.
  }, [
    open,
    root,
    needle,
    tagQuery,
    mode,
    contentMode,
    scanMode,
    parsed.mode,
    parsed.scope,
    extKey,
    hasFilters,
    showHidden,
  ]);

  // The rendered list is always filtered: size/date never need a backend ask.
  const visible = useMemo(() => {
    const now = Date.now();
    const filtered = results.filter((hit) => {
      if (hit.kind === null) {
        return !hasFilters;
      }
      return matchesEntryFilters(entryOfHit(hit), filters, now);
    });
    return parsed.limit !== null ? filtered.slice(0, parsed.limit) : filtered;
  }, [results, filters, hasFilters, parsed.limit]);

  // Filter changes shrink the list: keep the active row inside it.
  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, visible.length - 1)));
  }, [visible.length]);

  const activeHit = visible[active];
  const previewHit =
    activeHit !== undefined &&
    (activeHit.kind === "file" || activeHit.kind === "dir")
      ? activeHit
      : null;
  const activePreviewKind: PreviewKind =
    previewHit !== null && previewHit.kind === "file"
      ? previewKind(entryOfHit(previewHit))
      : "none";
  // Content hits carry their own snippet instead of a text preview.
  const textPreviewPath =
    previewHit !== null &&
    previewHit.snippet === undefined &&
    activePreviewKind === "text"
      ? previewHit.path
      : null;

  useEffect(() => {
    if (!open || textPreviewPath === null) {
      setPreview({ state: "idle" });
      return;
    }
    let cancelled = false;
    setPreview({ state: "loading" });
    readPreview(textPreviewPath)
      .then((text) => {
        if (!cancelled) {
          setPreview({ state: "ok", text });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreview({ state: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, textPreviewPath]);

  if (!open) {
    return null;
  }

  function switchMode(next: SearchMode): void {
    if (next === mode) {
      return;
    }
    setMode(next);
    setResults([]);
    setActive(0);
    setFailed(false);
    setIndexing(false);
    setSearching(false);
    setPreview({ state: "idle" });
  }

  /** Dirs navigate into; files and meta hits are revealed in their parent. */
  function commit(index: number): void {
    const hit = visible[index];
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

  /** Ctrl+Enter: open the active result in a new tab instead of the current one. */
  function openInNewTab(index: number): void {
    const hit = visible[index];
    if (hit === undefined) {
      return;
    }
    if (hit.kind === "dir") {
      void useStore.getState().openTab(hit.path);
    } else {
      const parent = parentOf(hit.path);
      if (parent !== null) {
        void useStore
          .getState()
          .openTab(parent)
          .then(() => {
            useStore.getState().select(hit.path);
          });
      }
    }
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement;
    // Filter fields and buttons keep their own keys; only Esc passes through.
    if (
      target.tagName === "SELECT" ||
      target.tagName === "BUTTON" ||
      (target.tagName === "INPUT" &&
        !target.classList.contains("palette__input"))
    ) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) =>
        Math.min(Math.max(0, visible.length - 1), index + 1),
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.ctrlKey) {
        openInNewTab(active);
      } else {
        commit(active);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  const list = visible.map((hit, index) => (
    <li
      key={`${hit.kind ?? "meta"}:${hit.path}:${hit.line ?? 0}:${index}`}
      className={index === active ? "palette__item active" : "palette__item"}
      data-tip={hit.path}
      onMouseDown={(event) => {
        event.preventDefault();
        // The first click on a row only selects it (the preview follows the
        // selection); the second click on the already-selected row opens it.
        if (index === active) {
          commit(index);
        } else {
          setActive(index);
        }
      }}
      onDoubleClick={() => commit(index)}
    >
      {hit.name}
      <span className="palette__item-path">{hit.path}</span>
      {hit.snippet !== undefined && (
        <span className="search-hit__snippet">
          {hit.line !== undefined && hit.line > 0
            ? `${hit.line}: ${hit.snippet}`
            : hit.snippet}
        </span>
      )}
    </li>
  ));

  const previewPanel =
    previewHit === null ? null : (
      <div className="search-preview">
        <div className="search-preview__name">{previewHit.name}</div>
        <div className="search-preview__path">{previewHit.path}</div>
        {previewHit.kind === "dir" ? (
          <div className="search-preview__meta">Папка</div>
        ) : (
          <>
            {activePreviewKind === "image" && (
              <img
                className="search-preview__image"
                src={convertFileSrc(previewHit.path)}
                alt={previewHit.name}
              />
            )}
            {previewHit.snippet !== undefined ? (
              <>
                <div className="search-preview__meta">
                  {previewHit.line !== undefined && previewHit.line > 0
                    ? `строка ${previewHit.line}`
                    : "Совпадение в содержимом"}
                </div>
                <pre className="search-preview__text">{previewHit.snippet}</pre>
              </>
            ) : activePreviewKind === "image" ? null : activePreviewKind ===
              "text" ? (
              <>
                <div className="search-preview__meta">
                  {preview.state === "loading" || preview.state === "idle"
                    ? "Читаю…"
                    : preview.state === "error"
                      ? "Не удалось прочитать"
                      : "Текст"}
                </div>
                {preview.state === "ok" && (
                  <pre className="search-preview__text">
                    {firstLines(preview.text)}
                  </pre>
                )}
              </>
            ) : (
              <div className="search-preview__meta">
                {previewHint(activePreviewKind)}
              </div>
            )}
          </>
        )}
      </div>
    );

  return (
    <div className="palette search-overlay" onKeyDown={onKeyDown}>
      <div className="search-overlay__mode">
        <button
          type="button"
          className={
            !contentMode
              ? "search-overlay__mode-btn active"
              : "search-overlay__mode-btn"
          }
          aria-pressed={!contentMode}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => switchMode("name")}
        >
          Имя
        </button>
        <button
          type="button"
          className={
            contentMode
              ? "search-overlay__mode-btn active"
              : "search-overlay__mode-btn"
          }
          aria-pressed={contentMode}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => switchMode("content")}
        >
          Содержимое
        </button>
      </div>
      <input
        className="palette__input"
        autoFocus
        placeholder={
          contentMode
            ? "Текст в файлах…"
            : "Файл в этой папке… ext:png size:>1MB mode:regex #тег"
        }
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <div className="search-overlay__filters">
        <input
          className="search-overlay__input"
          placeholder="расширения: pdf, docx"
          aria-label="Фильтр по расширениям"
          value={extText}
          onChange={(event) => {
            setExtText(event.target.value);
          }}
        />
        <select
          className="search-overlay__select"
          aria-label="Минимальный размер"
          value={sizeFilter}
          onChange={(event) => {
            setSizeFilter(Number(event.target.value));
          }}
        >
          {SIZE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          className="search-overlay__select"
          aria-label="Дата изменения"
          value={dateFilter === null ? "any" : String(dateFilter)}
          onChange={(event) => {
            const raw = event.target.value;
            setDateFilter(raw === "any" ? null : Number(raw));
          }}
        >
          {DATE_OPTIONS.map((option) => (
            <option
              key={option.label}
              value={option.value === null ? "any" : String(option.value)}
            >
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className="search-overlay__syntax" aria-label="Синтаксис запроса">
        <code>ext:png,jpg</code>
        <code>size:&gt;1MB</code>
        <code>size:10KB..1MB</code>
        <code>modified:today|7d|&gt;2024-01-01</code>
        <code>mode:fuzzy|substr|exact|regex|glob</code>
        <code>scope:name|path|content</code>
        <code>limit:20</code>
        {(parsed.errors.length > 0 || modeNote !== null) && (
          <span className="search-overlay__syntax-error">
            {[...parsed.errors, ...(modeNote !== null ? [modeNote] : [])].join(" · ")}
          </span>
        )}
      </div>
      <div className="search-overlay__body">
        <ul className="palette__list search-overlay__list">
          {tagQuery !== null && (
            <li className="palette__tag">Тег: #{tagQuery}</li>
          )}
          {preliminary && !failed && (
            <li className="search-overlay__prelim">
              Предварительные результаты по фильтру
            </li>
          )}
          {list}
          {indexing && needle !== "" && !failed && (
            <li className="palette__empty">Индексирую…</li>
          )}
          {searching && !failed && (
            <li className="palette__empty">
              {contentMode && needle !== "" ? "Ищу в файлах…" : "Ищу файлы…"}
            </li>
          )}
          {queryError !== null && !searching && !failed && (
            <li className="palette__empty">{queryError}</li>
          )}
          {(needle !== "" || preliminary) &&
            visible.length === 0 &&
            !indexing &&
            !searching &&
            !failed &&
            queryError === null && (
              <li className="palette__empty">Ничего не найдено</li>
            )}
          {failed && <li className="palette__empty">Поиск не удался</li>}
        </ul>
        {previewPanel}
      </div>
      <div className="search-overlay__hint">
        ↑↓ выбрать · клик — превью, второй клик или Enter — открыть · Ctrl+Enter — в новой вкладке · Esc — закрыть
      </div>
    </div>
  );
}
