import { useEffect, useState } from "react";

import { sysMetrics, type Drive, type SysMetrics } from "../fs/api";
import { formatSize } from "../format";
import { splitPath } from "../path/breadcrumbs";

interface HomeViewProps {
  drives: Drive[];
  homePath: string | null;
  bookmarks: string[];
  /** Navigate the active pane to a path (drive root, home folder, bookmark). */
  onOpen: (path: string) => void;
}

/** How often the CPU/RAM/GPU gauges poll the backend. */
const METRICS_POLL_MS = 1500;

function percentOf(used: number, total: number | null): number {
  if (total === null || total <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (used / total) * 100));
}

/**
 * Home dashboard: live CPU/RAM/GPU gauges, drives with fill bars (click to
 * open) and quick links to the home folder and bookmarks. Shown when the
 * active pane has the empty home path.
 */
export function HomeView({ drives, homePath, bookmarks, onOpen }: HomeViewProps) {
  const [metrics, setMetrics] = useState<SysMetrics | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      sysMetrics()
        .then((next) => {
          if (!cancelled) {
            setMetrics(next);
          }
        })
        .catch((err) => {
          console.error("fx_sys_metrics failed", err);
        });
    };
    poll();
    const timer = window.setInterval(poll, METRICS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div className="home">
      <div className="home__inner">
        <section className="home__section">
          <h2 className="home__heading">Система</h2>
          <div className="gauges">
            <Gauge label="CPU" value={metrics?.cpuPercent ?? null} />
            <Gauge
              label="RAM"
              value={metrics?.memPercent ?? null}
              detail={
                metrics === null
                  ? undefined
                  : `${formatSize(metrics.memUsedBytes, "file")} из ${formatSize(metrics.memTotalBytes, "file")}`
              }
            />
            <Gauge label="GPU" value={metrics?.gpuPercent ?? null} />
          </div>
        </section>

        <section className="home__section">
          <h2 className="home__heading">Диски</h2>
          {drives.length === 0 ? (
            <div className="home__empty">Диски не найдены</div>
          ) : (
            <div className="disk-grid">
              {drives.map((drive) => {
                const ready =
                  drive.freeBytes !== null && drive.totalBytes !== null;
                const usedBytes = ready
                  ? drive.totalBytes! - drive.freeBytes!
                  : 0;
                const used = percentOf(usedBytes, drive.totalBytes);
                return (
                  <button
                    key={drive.path}
                    type="button"
                    className="disk"
                    title={`Открыть ${drive.path}`}
                    onClick={() => onOpen(drive.path)}
                  >
                    <span className="disk__top">
                      <span className="disk__name">{drive.label}</span>
                      <span className="disk__percent">
                        {ready ? `${Math.round(used)}%` : "—"}
                      </span>
                    </span>
                    <span className="disk__bar" aria-hidden="true">
                      <span
                        className={
                          used >= 90 ? "disk__fill disk__fill--full" : "disk__fill"
                        }
                        style={{ width: `${used}%` }}
                      />
                    </span>
                    <span className="disk__info">
                      {ready
                        ? `Свободно ${formatSize(drive.freeBytes!, "file")} из ${formatSize(drive.totalBytes!, "file")}`
                        : "Носитель не готов"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {(homePath !== null || bookmarks.length > 0) && (
          <section className="home__section">
            <h2 className="home__heading">Быстрый переход</h2>
            <div className="home__links">
              {homePath !== null && (
                <button
                  type="button"
                  className="home__link"
                  title={homePath}
                  onClick={() => onOpen(homePath)}
                >
                  Домашняя папка
                </button>
              )}
              {bookmarks.map((path) => (
                <button
                  key={path}
                  type="button"
                  className="home__link"
                  title={path}
                  onClick={() => onOpen(path)}
                >
                  {splitPath(path).at(-1)?.label ?? path}
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Ring gauge for one load metric; null renders as a dash (no data). */
function Gauge({
  label,
  value,
  detail,
}: {
  label: string;
  value: number | null;
  detail?: string;
}) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const clamped = value === null ? 0 : Math.min(100, Math.max(0, value));
  const dash = (clamped / 100) * circumference;
  const level =
    value === null ? "" : value >= 90 ? " gauge--high" : value >= 75 ? " gauge--warn" : "";

  return (
    <div className={`gauge${level}`}>
      <div className="gauge__dial">
        <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
          <circle className="gauge__track" cx="42" cy="42" r={radius} />
          <circle
            className="gauge__value"
            cx="42"
            cy="42"
            r={radius}
            strokeDasharray={`${dash} ${circumference - dash}`}
            transform="rotate(-90 42 42)"
          />
        </svg>
        <span className="gauge__num">
          {value === null ? "—" : `${Math.round(value)}%`}
        </span>
      </div>
      <div className="gauge__label">{label}</div>
      {detail !== undefined && <div className="gauge__detail">{detail}</div>}
    </div>
  );
}
