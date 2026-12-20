// Cleanup page: scans the safe junk categories, lets the user pick what to
// delete, then runs the cleanup with live progress and an optional stop.
import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import {
  CLEANUP_CATEGORIES,
  cleanupPercent,
  defaultSelection,
  fileCountLabel,
  selectionSummary,
  type CleanupCategory,
  type CleanupCategoryId,
  type CleanupProgress,
  type CleanupResult,
} from "../cleanup/cleanup";
import { CLEANUP_PROGRESS_EVENT, cleanupCancel, cleanupRun, cleanupScan } from "../fs/api";
import { formatSize } from "../format";
import { baseNameOf } from "../state/opJob";

interface CleanupViewProps {
  /** Called after a cleanup run finished (drive usage may have changed). */
  onFinished?: () => void;
}

function CategoryIcon({ id }: { id: CleanupCategoryId }) {
  switch (id) {
    case "user-temp":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9.5" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M9 6v3.7l2.4 1.6M6.6 2.6h4.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case "browser-cache":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <ellipse cx="9" cy="9" rx="2.8" ry="6.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M2.9 9h12.2" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      );
    case "crash-dumps":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M9 2.6 15.6 14H2.4L9 2.6Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M9 7v3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="9" cy="12.2" r="0.8" fill="currentColor" />
        </svg>
      );
    case "system-temp":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M9 2v2.2M9 13.8V16M2 9h2.2M13.8 9H16M4.1 4.1l1.6 1.6M12.3 12.3l1.6 1.6M13.9 4.1l-1.6 1.6M5.7 12.3l-1.6 1.6"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case "recycle-bin":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M3.4 5.4h11.2M7 5.4V3.8h4v1.6M5 5.4l.7 9.2h6.6l.7-9.2M7.5 8v4M10.5 8v4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export function CleanupView({ onFinished }: CleanupViewProps) {
  const [categories, setCategories] = useState<CleanupCategory[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<CleanupProgress | null>(null);
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const updateFromScan = useCallback((found: CleanupCategory[]) => {
    setCategories(found);
    setSelected(defaultSelection(found));
  }, []);

  const scan = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    try {
      const found = await cleanupScan();
      updateFromScan(found);
    } catch (err) {
      setScanError(String(err));
    } finally {
      setScanning(false);
    }
  }, [updateFromScan]);

  useEffect(() => {
    void scan();
  }, [scan]);

  useEffect(() => {
    const pending = listen<CleanupProgress>(CLEANUP_PROGRESS_EVENT, (event) => {
      setProgress(event.payload);
    });
    return () => {
      void pending.then((unlisten) => unlisten());
    };
  }, []);

  const summary = selectionSummary(categories ?? [], selected);
  const allIds = (categories ?? []).filter((item) => item.available).map((item) => item.id);
  const allSummary = selectionSummary(categories ?? [], allIds);
  const canClean = !running && !scanning && selected.size > 0 && summary.files > 0;
  const percent = cleanupPercent(progress);
  const indeterminate = running && percent === null;

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    setResult(null);
    setConfirming(false);
  }

  function manualRescan(): void {
    setResult(null);
    setError(null);
    setConfirming(false);
    void scan();
  }

  async function confirmClean(): Promise<void> {
    setConfirming(false);
    setError(null);
    setResult(null);
    setRunning(true);
    setCancelling(false);
    const start = selectionSummary(categories ?? [], selected);
    setProgress({
      bytesDone: 0,
      bytesTotal: start.bytes,
      filesDone: 0,
      filesTotal: start.files,
      current: "",
    });
    try {
      const outcome = await cleanupRun([...selected]);
      setResult(outcome);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
      setCancelling(false);
      setProgress(null);
      onFinished?.();
      try {
        const found = await cleanupScan();
        updateFromScan(found);
      } catch {
        // Keep the previous numbers when the rescan fails after cleaning.
      }
    }
  }

  async function stopCleanup(): Promise<void> {
    if (cancelling) {
      return;
    }
    setCancelling(true);
    try {
      await cleanupCancel();
    } catch (err) {
      setCancelling(false);
      setError(String(err));
    }
  }

  const rows = CLEANUP_CATEGORIES.map((meta) => ({
    meta,
    category: categories?.find((item) => item.id === meta.id) ?? null,
  })).filter(
    ({ category }) => category !== null && category.available,
  ) as Array<{ meta: (typeof CLEANUP_CATEGORIES)[number]; category: CleanupCategory }>;

  return (
    <main className="cleanup">
      <div className="cleanup__inner">
        <header className="cleanup__hero">
          <div className="cleanup__hero-text">
            <span className="cleanup__eyebrow">Обслуживание</span>
            <h1 className="cleanup__title">Очистка мусора</h1>
            <p className="cleanup__subtitle">
              Временные файлы, кэши браузеров, отчёты о падениях и корзина. Личные
              документы, папки проектов и настройки не затрагиваются.
            </p>
          </div>
          <div className="cleanup__hero-total">
            <span className="cleanup__hero-total-label">Найдено</span>
            <span className="cleanup__hero-total-value">
              {categories === null ? "…" : formatSize(allSummary.bytes, "file")}
            </span>
            <span className="cleanup__hero-total-files">
              {categories === null ? "сканирую" : fileCountLabel(allSummary.files)}
            </span>
          </div>
        </header>

        {running && (
          <section className="cleanup__progress" role="status" aria-live="polite">
            <div className="cleanup__progress-head">
              <span className="cleanup__progress-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16">
                  <path
                    d="M2.8 4.8h10.4M6.2 4.8V3.4h3.6v1.4M4.3 4.8l.6 8.4h6.2l.6-8.4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <div className="cleanup__progress-text">
                <span className="cleanup__progress-title">
                  {cancelling ? "Останавливаю…" : "Очистка…"}
                </span>
                <span className="cleanup__progress-current">
                  {progress !== null && progress.current !== ""
                    ? baseNameOf(progress.current)
                    : "Подсчёт размера…"}
                </span>
              </div>
              {percent !== null && (
                <span className="cleanup__progress-percent">{percent}%</span>
              )}
              <button
                type="button"
                className="cleanup__stop"
                disabled={cancelling}
                onClick={() => void stopCleanup()}
              >
                {cancelling ? "Останавливаю…" : "Остановить"}
              </button>
            </div>
            <div
              className={
                indeterminate
                  ? "cleanup__bar cleanup__bar--indeterminate"
                  : "cleanup__bar"
              }
              aria-hidden="true"
            >
              <span
                className="cleanup__bar-fill"
                style={indeterminate ? undefined : { width: `${percent ?? 0}%` }}
              />
            </div>
            <div className="cleanup__progress-meta">
              <span>
                {progress === null
                  ? ""
                  : `${fileCountLabel(progress.filesDone)} из ${fileCountLabel(progress.filesTotal)}`}
              </span>
              {progress !== null && progress.bytesTotal > 0 && (
                <span>
                  {formatSize(progress.bytesDone, "file")} из{" "}
                  {formatSize(progress.bytesTotal, "file")}
                </span>
              )}
            </div>
          </section>
        )}

        {result !== null && !running && (
          <section
            className={
              result.cancelled
                ? "cleanup__result cleanup__result--stopped"
                : "cleanup__result"
            }
            role="status"
            aria-live="polite"
          >
            <span className="cleanup__result-icon" aria-hidden="true">
              {result.cancelled ? (
                <svg width="18" height="18" viewBox="0 0 18 18">
                  <path
                    d="M4.4 9h9.2"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 18 18">
                  <path
                    d="M3.4 9.6 7 13.2 14.6 5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </span>
            <div className="cleanup__result-text">
              <span className="cleanup__result-title">
                {result.cancelled ? "Очистка остановлена" : "Готово"}
              </span>
              <span className="cleanup__result-detail">
                Освобождено {formatSize(result.freedBytes, "file")} · удалено{" "}
                {fileCountLabel(result.removedFiles)}
                {result.skippedFiles > 0
                  ? ` · пропущено ${fileCountLabel(result.skippedFiles)}`
                  : ""}
              </span>
            </div>
          </section>
        )}

        <section className="cleanup__section">
          <div className="cleanup__section-head">
            <h2 className="cleanup__heading">Категории</h2>
            <button
              type="button"
              className="cleanup__rescan"
              disabled={running || scanning}
              onClick={manualRescan}
            >
              {scanning ? "Сканирую…" : "Сканировать снова"}
            </button>
          </div>

          {scanError !== null && (
            <p className="cleanup__error" role="alert">
              Не удалось просканировать: {scanError}
            </p>
          )}

          {categories === null ? (
            <div className="cleanup__list cleanup__list--loading">
              <span className="cleanup__skeleton" />
              <span className="cleanup__skeleton" />
              <span className="cleanup__skeleton" />
            </div>
          ) : rows.length === 0 ? (
            <p className="cleanup__empty">Ничего подходящего для очистки не найдено.</p>
          ) : (
            <div className="cleanup__list">
              {rows.map(({ meta, category }) => {
                const checked = selected.has(meta.id);
                const empty = category.files === 0;
                const disabled = running || scanning || empty;
                return (
                  <label
                    key={meta.id}
                    className={
                      "cleanup__item" +
                      (checked ? " cleanup__item--on" : "") +
                      (empty ? " cleanup__item--empty" : "") +
                      (disabled ? " cleanup__item--disabled" : "")
                    }
                  >
                    <input
                      type="checkbox"
                      className="cleanup__check"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(meta.id)}
                    />
                    <span
                      className="cleanup__item-icon"
                      data-id={meta.id}
                      aria-hidden="true"
                    >
                      <CategoryIcon id={meta.id} />
                    </span>
                    <span className="cleanup__item-text">
                      <span className="cleanup__item-title">{meta.title}</span>
                      <span className="cleanup__item-desc">{meta.description}</span>
                    </span>
                    <span className="cleanup__item-stat">
                      <span className="cleanup__item-size">
                        {empty ? "Пусто" : formatSize(category.bytes, "file")}
                      </span>
                      {!empty && (
                        <span className="cleanup__item-files">
                          {fileCountLabel(category.files)}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </section>

        {error !== null && (
          <p className="cleanup__error" role="alert">
            Ошибка очистки: {error}
          </p>
        )}

        <footer
          className={
            confirming ? "cleanup__footer cleanup__footer--confirm" : "cleanup__footer"
          }
        >
          {confirming ? (
            <>
              <div className="cleanup__confirm-text">
                <span className="cleanup__confirm-title">Удалить выбранное безвозвратно?</span>
                <span className="cleanup__confirm-detail">
                  Освободится {formatSize(summary.bytes, "file")} · {fileCountLabel(summary.files)}
                </span>
              </div>
              <div className="cleanup__actions">
                <button
                  type="button"
                  className="cleanup__btn"
                  onClick={() => setConfirming(false)}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="cleanup__btn cleanup__btn--danger"
                  onClick={() => void confirmClean()}
                >
                  Очистить безвозвратно
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="cleanup__summary">
                <span className="cleanup__summary-label">Выбрано</span>
                <span className="cleanup__summary-value">
                  {selected.size === 0
                    ? "ничего не отмечено"
                    : `${formatSize(summary.bytes, "file")} · ${fileCountLabel(summary.files)}`}
                </span>
              </div>
              <div className="cleanup__actions">
                <button
                  type="button"
                  className="cleanup__btn cleanup__btn--primary"
                  disabled={!canClean}
                  onClick={() => setConfirming(true)}
                >
                  Очистить выбранное
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
    </main>
  );
}
